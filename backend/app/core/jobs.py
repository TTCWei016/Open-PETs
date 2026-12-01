"""非同步任務與分塊上傳的記憶體登錄表（★ 2026-12-01）。

背景：經 cloudflared 等公開通道連線時，單一 HTTP 請求超過約 100 秒就會被中斷（524）；算的是「等後端回應」的時間，上傳與下載的傳輸時間不算（實測單次上傳 200 秒、下載 266 秒都完成）；
100 萬～500 萬筆的處理與資料傳輸都會超過。這裡提供兩個機制，讓網頁介面的每一個請求都很短：

1. 分塊上傳：大檔切成多個小請求上傳（每塊 ≤ 32 MB），收齊後組成一份資料，供任務引用。
2. 非同步任務：提交後立刻回任務編號，運算在背景執行，用戶端輪詢狀態，完成後以 HTTP Range 分段下載結果。

★ 全部只放在行程記憶體，不寫磁碟：維持「資料僅於處理期間使用、不寫入伺服器磁碟」的承諾。
  代價：容器重啟（含被系統結束）時，進行中的任務與結果全部消失，輪詢會得到 404；用戶端據此提示重新計算。
  完成的任務只保留 JOB_RETENTION 分鐘（預設 10），結果被完整下載後更快釋放；閒置的上傳 30 分鐘清掉。
  記憶體總額有上限（OPEN_PETS_ASYNC_MEMORY_MB，預設 2048），超過回 ERR_BUSY（429），避免這些暫存把容器擠爆。

本模組只管「狀態與額度」，不碰 HTTP；端點在 app/api/jobs_router.py。
"""
import asyncio
import math
import os
import threading
import time
import uuid
from dataclasses import dataclass, field

from app.core.errors import PetsError

MEMORY_MB_ENV = "OPEN_PETS_ASYNC_MEMORY_MB"
RETENTION_MINUTES_ENV = "OPEN_PETS_JOB_RETENTION_MINUTES"
MAX_QUEUE_ENV = "OPEN_PETS_ASYNC_MAX_QUEUE"
MAX_JOBS_PER_USER_ENV = "OPEN_PETS_ASYNC_MAX_JOBS_PER_USER"
CHUNK_MB_ENV = "OPEN_PETS_ASYNC_CHUNK_MB"

DEFAULT_MEMORY_MB = 2048
DEFAULT_RETENTION_MINUTES = 10
DEFAULT_MAX_QUEUE = 4
DEFAULT_MAX_JOBS_PER_USER = 2
DEFAULT_CHUNK_MB = 32
UPLOAD_IDLE_SECONDS = 30 * 60
# 結果被完整下載後，再保留這麼久（讓最後一段下載失敗時還能重抓）
RELEASE_AFTER_DOWNLOAD_SECONDS = 60

STATE_QUEUED = "queued"
STATE_RUNNING = "running"
STATE_DONE = "done"
STATE_FAILED = "failed"
STATE_CANCELLED = "cancelled"
ACTIVE_STATES = (STATE_QUEUED, STATE_RUNNING)


def _positive_int_env(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    if not math.isfinite(value) or value <= 0:
        return default
    return math.ceil(value)


def get_memory_limit_bytes() -> int:
    return _positive_int_env(MEMORY_MB_ENV, DEFAULT_MEMORY_MB) * 1024 * 1024


def get_retention_seconds() -> int:
    return _positive_int_env(RETENTION_MINUTES_ENV, DEFAULT_RETENTION_MINUTES) * 60


def get_max_queue() -> int:
    return _positive_int_env(MAX_QUEUE_ENV, DEFAULT_MAX_QUEUE)


def get_max_jobs_per_user() -> int:
    return _positive_int_env(MAX_JOBS_PER_USER_ENV, DEFAULT_MAX_JOBS_PER_USER)


def get_chunk_bytes() -> int:
    return _positive_int_env(CHUNK_MB_ENV, DEFAULT_CHUNK_MB) * 1024 * 1024


@dataclass
class UploadSession:
    upload_id: str
    owner: str
    size: int
    filename: str
    chunk_bytes: int
    chunks: dict[int, bytes] = field(default_factory=dict)
    data: bytes | bytearray | None = None  # complete 之後的完整內容
    touched_at: float = field(default_factory=time.monotonic)

    @property
    def total_chunks(self) -> int:
        return max(1, math.ceil(self.size / self.chunk_bytes))


@dataclass
class Job:
    job_id: str
    owner: str
    username: str
    kind: str
    state: str = STATE_QUEUED
    created_at: float = field(default_factory=time.monotonic)
    started_at: float | None = None
    finished_at: float | None = None
    # 運算輸入：欄位名 → (檔名, 位元組)；結束後（無論成敗）立刻釋放
    inputs: dict[str, tuple[str, bytes | bytearray]] | None = None
    input_bytes: int = 0
    result: bytes | bytearray | None = None
    result_headers: dict[str, str] = field(default_factory=dict)
    error: dict | None = None
    run_id: str | None = None
    discard_when_done: bool = False
    expires_at: float | None = None
    fully_downloaded: bool = False
    task: asyncio.Task | None = None


class JobRegistry:
    """行程內的任務與上傳登錄表；單一 uvicorn 行程下使用（compute 的運算名額也是行程內的）。"""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.jobs: dict[str, Job] = {}
        self.uploads: dict[str, UploadSession] = {}
        self.reserved_bytes = 0

    # ── 額度 ────────────────────────────────────────────────────────────────
    def _reserve(self, size: int) -> None:
        with self._lock:
            limit = get_memory_limit_bytes()
            if self.reserved_bytes + size > limit:
                raise PetsError(
                    "ERR_BUSY",
                    f"伺服器暫存空間不足（上限 {limit // 1024 // 1024} MB，已用 "
                    f"{self.reserved_bytes // 1024 // 1024} MB）。請稍後再試，或等其他人的運算完成。",
                )
            self.reserved_bytes += size

    def _release(self, size: int) -> None:
        with self._lock:
            self.reserved_bytes = max(0, self.reserved_bytes - size)

    # ── 分塊上傳 ────────────────────────────────────────────────────────────
    def create_upload(self, owner: str, size: int, filename: str, max_bytes: int) -> UploadSession:
        self.sweep()
        if size <= 0:
            raise PetsError("ERR_INVALID_PARAM", "上傳大小必須大於 0。")
        if max_bytes and size > max_bytes:
            raise PetsError(
                "ERR_PAYLOAD_TOO_LARGE",
                f"上傳內容 {size / 1024 / 1024:.1f} MB 超過伺服器允許的上限 {max_bytes / 1024 / 1024:.0f} MB。",
            )
        self._reserve(size)
        session = UploadSession(
            upload_id=uuid.uuid4().hex, owner=owner, size=size,
            filename=(filename or "upload")[:255], chunk_bytes=get_chunk_bytes(),
        )
        with self._lock:
            self.uploads[session.upload_id] = session
        return session

    def get_upload(self, upload_id: str, owner: str) -> UploadSession:
        with self._lock:
            session = self.uploads.get(upload_id)
        if session is None or session.owner != owner:
            raise PetsError("ERR_NOT_FOUND", "找不到這個上傳（可能已過期，或伺服器已重新啟動）。")
        session.touched_at = time.monotonic()
        return session

    def put_chunk(self, upload_id: str, owner: str, index: int, body: bytes) -> None:
        session = self.get_upload(upload_id, owner)
        if session.data is not None:
            raise PetsError("ERR_BAD_REQUEST", "這個上傳已經完成，不能再補塊。")
        if not 0 <= index < session.total_chunks:
            raise PetsError("ERR_INVALID_PARAM", f"塊編號 {index} 超出範圍（0～{session.total_chunks - 1}）。")
        if len(body) > session.chunk_bytes:
            raise PetsError("ERR_PAYLOAD_TOO_LARGE", f"單塊不得超過 {session.chunk_bytes} 位元組。")
        expected = session.size - index * session.chunk_bytes
        if index < session.total_chunks - 1 and len(body) != session.chunk_bytes:
            raise PetsError("ERR_INVALID_PARAM", f"第 {index} 塊應為 {session.chunk_bytes} 位元組，收到 {len(body)}。")
        if index == session.total_chunks - 1 and len(body) != expected:
            raise PetsError("ERR_INVALID_PARAM", f"最後一塊應為 {expected} 位元組，收到 {len(body)}。")
        session.chunks[index] = body  # 重送同一塊＝覆寫（冪等）

    def complete_upload(self, upload_id: str, owner: str, total_chunks: int) -> int:
        session = self.get_upload(upload_id, owner)
        if session.data is not None:
            return len(session.data)
        if total_chunks != session.total_chunks:
            raise PetsError("ERR_UPLOAD_INCOMPLETE", f"塊數不符：宣告 {total_chunks}，應為 {session.total_chunks}。")
        missing = [i for i in range(session.total_chunks) if i not in session.chunks]
        if missing:
            raise PetsError("ERR_UPLOAD_INCOMPLETE", f"還缺 {len(missing)} 塊（例如第 {missing[0]} 塊）。")
        data = bytearray(session.size)
        offset = 0
        for index in range(session.total_chunks):
            chunk = session.chunks.pop(index)
            data[offset:offset + len(chunk)] = chunk
            offset += len(chunk)
        session.chunks.clear()
        session.data = data
        return len(data)

    def take_upload(self, upload_id: str, owner: str) -> tuple[str, bytes | bytearray]:
        """取走已完成的上傳（記憶體額度的歸屬轉給任務，不重複計算）。"""
        session = self.get_upload(upload_id, owner)
        if session.data is None:
            raise PetsError("ERR_UPLOAD_INCOMPLETE", "這個上傳還沒有完成（尚未呼叫 complete）。")
        with self._lock:
            self.uploads.pop(upload_id, None)
        return session.filename, session.data

    # ── 任務 ────────────────────────────────────────────────────────────────
    def active_count(self, owner: str | None = None) -> int:
        with self._lock:
            return sum(
                1 for job in self.jobs.values()
                if job.state in ACTIVE_STATES and (owner is None or job.owner == owner)
            )

    def create_job(
        self, job_id: str, owner: str, username: str, kind: str,
        inputs: dict[str, tuple[str, bytes | bytearray]], reserved_already: int,
    ) -> Job:
        """登記任務。inputs 的記憶體額度：來自上傳者在 create_upload 已預留（reserved_already），其餘在此補預留。"""
        self.sweep()
        with self._lock:
            if self.active_count(owner) >= get_max_jobs_per_user():
                raise PetsError("ERR_BUSY", "你已有進行中的運算，請等它完成或先取消。")
            if self.active_count() >= get_max_queue():
                raise PetsError("ERR_BUSY", "伺服器的運算佇列已滿，請稍後再試。")
        total = sum(len(data) for _name, data in inputs.values())
        extra = max(0, total - reserved_already)
        if extra:
            self._reserve(extra)
        job = Job(
            job_id=job_id, owner=owner, username=username, kind=kind,
            inputs=inputs, input_bytes=max(total, reserved_already),
        )
        with self._lock:
            self.jobs[job_id] = job
        return job

    def get_job(self, job_id: str, owner: str) -> Job:
        with self._lock:
            job = self.jobs.get(job_id)
        if job is None or job.owner != owner:
            raise PetsError("ERR_JOB_NOT_FOUND", "找不到這個運算任務（可能已過期，或伺服器已重新啟動）。")
        return job

    def queue_position(self, job: Job) -> int | None:
        if job.state != STATE_QUEUED:
            return None
        with self._lock:
            earlier = sum(
                1 for other in self.jobs.values()
                if other.state in ACTIVE_STATES and other.created_at < job.created_at
            )
        return earlier + 1

    def release_bytes(self, size: int) -> None:
        """歸還已預留但沒有被任務使用的額度（例如提交失敗時取走的上傳）。"""
        self._release(size)

    def release_inputs(self, job: Job) -> None:
        with self._lock:
            if job.inputs is not None:
                self._release(job.input_bytes)
                job.inputs = None
                job.input_bytes = 0

    def finish_job(self, job: Job, state: str) -> None:
        """運算結束：釋放輸入、依成敗登記結果額度、設定保留期限。"""
        self.release_inputs(job)
        with self._lock:
            job.state = state
            job.finished_at = time.monotonic()
            job.expires_at = job.finished_at + get_retention_seconds()
            if job.result is not None:
                # 算完才知道結果大小：無法再拒絕，只登記額度（之後的新請求會因額度不足而被擋）
                self.reserved_bytes += len(job.result)
            if job.discard_when_done:
                self._drop(job)

    def touch(self, job: Job) -> None:
        """每次有人下載結果就把保留期限往後延（滑動期限）：慢速連線下載大結果可能花很久（例如 1 GiB 在 6 Mbps 約 23 分鐘），
        不能因為「完成後 10 分鐘」這個固定期限在下載到一半時被清掉。已完整下載的任務不再延長。"""
        if job.fully_downloaded:
            return
        job.expires_at = max(job.expires_at or 0.0, time.monotonic() + get_retention_seconds())

    def mark_downloaded(self, job: Job) -> None:
        """最後一段已送出：稍後釋放（保留一小段時間讓最後一段可重抓）。"""
        deadline = time.monotonic() + RELEASE_AFTER_DOWNLOAD_SECONDS
        job.fully_downloaded = True
        job.expires_at = deadline

    def _drop(self, job: Job) -> None:
        with self._lock:
            if self.jobs.pop(job.job_id, None) is None:
                return
            if job.result is not None:
                self._release(len(job.result))
                job.result = None
            if job.inputs is not None:
                self._release(job.input_bytes)
                job.inputs = None

    def discard(self, job: Job) -> None:
        """DELETE：進行中的任務在結束時移除，已結束的立刻移除。"""
        with self._lock:
            if job.state in ACTIVE_STATES:
                job.discard_when_done = True
            else:
                self._drop(job)

    def sweep(self) -> None:
        """清掉過期的任務與閒置的上傳。"""
        now = time.monotonic()
        with self._lock:
            for job in list(self.jobs.values()):
                if job.state not in ACTIVE_STATES and job.expires_at is not None and now >= job.expires_at:
                    self._drop(job)
            for session in list(self.uploads.values()):
                if now - session.touched_at >= UPLOAD_IDLE_SECONDS:
                    self.uploads.pop(session.upload_id, None)
                    self._release(session.size)

    def reset(self) -> None:
        """測試用：清空全部。"""
        with self._lock:
            self.jobs.clear()
            self.uploads.clear()
            self.reserved_bytes = 0


_registry = JobRegistry()


def get_registry() -> JobRegistry:
    return _registry


def async_capabilities() -> dict:
    """GET /settings 回報的能力：前端據此決定要不要用非同步模式、分塊多大。"""
    return {"async_jobs": True, "async_chunk_mb": get_chunk_bytes() // 1024 // 1024}


async def sweep_forever(interval_seconds: float = 30.0) -> None:
    """lifespan 背景工作：定期清掃過期的任務與上傳。"""
    while True:
        await asyncio.sleep(interval_seconds)
        try:
            _registry.sweep()
        except Exception:  # noqa: BLE001 — 清掃失敗不影響服務
            pass
