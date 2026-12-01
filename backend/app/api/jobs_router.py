"""非同步任務與分塊上傳端點（★ 2026-12-01）。

為什麼：經 cloudflared 等公開通道連線時，單一 HTTP 請求超過約 100 秒就會被中斷（524）；算的是「等後端回應」的時間，上傳與下載的傳輸時間不算（實測單次上傳 200 秒、下載 266 秒都完成）。
這組端點把「上傳 → 運算 → 下載」拆成很多個短請求：

    POST /uploads → PUT /uploads/{id}/chunks/{n} … → POST /uploads/{id}/complete      （大檔分塊上傳，可略過）
    POST /jobs/{kind}                      提交，立刻回 202 與 job_id
    GET  /jobs/{id}                        輪詢狀態（queued／running／done／failed／cancelled）
    GET  /jobs/{id}/result                 完成後下載，支援 HTTP Range 分段
    DELETE /jobs/{id}                      取消並釋放

運算本身直接重用既有的六個處理端點（以行程內 ASGI 呼叫，見 app/api/asgi_call）：審計紀錄、系統日誌、
X-Run-Id、回應標頭與錯誤格式與同步路徑完全相同，既有的同步端點一律不變。
全部只放記憶體，不寫磁碟，規則與限額見 app/core/jobs。
"""
import asyncio
import json
import re
import time
import uuid

from fastapi import APIRouter, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.datastructures import UploadFile

from app.api.asgi_call import FormPart, call_asgi
from app.api.compute import _HANDLE_PATTERN, cancel_run, register_start_hook, unregister_start_hook
from app.core.errors import PetsError
from app.core.jobs import (
    STATE_CANCELLED,
    STATE_DONE,
    STATE_FAILED,
    STATE_QUEUED,
    STATE_RUNNING,
    Job,
    get_registry,
)
from app.core.settings import get_max_upload_bytes

router = APIRouter(tags=["非同步任務"])

# kind → (處理端點路徑, 資料檔欄位)。設定檔一律以 config 欄位直接上傳（很小）。
JOB_KINDS: dict[str, tuple[str, tuple[str, ...]]] = {
    "preprocess": ("preprocess", ("file",)),
    "k-anonymity": ("k-anonymity", ("file",)),
    "dp": ("dp", ("file",)),
    "risk-k-anonymity": ("risk/k-anonymity", ("original",)),
    "risk-dp": ("risk/dp", ("original",)),
    "risk-cap": ("risk/cap", ("original", "processed")),
}
# 回應標頭中要留給用戶端的（品質／預算報告、檔名、run id）；其餘（安全標頭等）下載時由本層重新產生
_KEPT_RESULT_HEADERS = ("content-type", "content-disposition", "x-quality-report", "x-budget-report", "x-run-id")


def _owner(request: Request) -> str:
    """任務歸屬：優先用不可變的 user_id，沒有時退回帳號名。"""
    state = request.state
    return str(getattr(state, "processing_user_id", None) or getattr(state, "processing_user", "") or "")


def _username(request: Request) -> str:
    return str(getattr(request.state, "processing_user", "") or "")


# ── 分塊上傳 ─────────────────────────────────────────────────────────────────
class UploadCreate(BaseModel):
    size: int = Field(..., description="完整檔案的位元組數")
    filename: str = Field("upload", max_length=255)


class UploadComplete(BaseModel):
    total_chunks: int


@router.post("/uploads", status_code=201)
async def create_upload(body: UploadCreate, request: Request):
    session = get_registry().create_upload(_owner(request), body.size, body.filename, get_max_upload_bytes())
    return {"upload_id": session.upload_id, "chunk_bytes": session.chunk_bytes, "total_chunks": session.total_chunks}


@router.put("/uploads/{upload_id}/chunks/{index}", status_code=204)
async def put_chunk(upload_id: str, index: int, request: Request):
    get_registry().put_chunk(upload_id, _owner(request), index, await request.body())
    return Response(status_code=204)


@router.post("/uploads/{upload_id}/complete")
async def complete_upload(upload_id: str, body: UploadComplete, request: Request):
    size = get_registry().complete_upload(upload_id, _owner(request), body.total_chunks)
    return {"size": size}


# ── 任務 ────────────────────────────────────────────────────────────────────
def _error_from_response(status: int, body: bytes) -> dict:
    """把處理端點的錯誤回應整理成狀態端點的 error 欄位（形狀與一般錯誤回應相同，另帶原 HTTP 狀態碼）。"""
    error: dict = {"http_status": status}
    try:
        parsed = json.loads(body.decode("utf-8"))
        if isinstance(parsed, dict):
            for key in ("error_code", "message", "recommendations"):
                if key in parsed:
                    error[key] = parsed[key]
            if "message" not in error and "detail" in parsed:
                error["message"] = str(parsed["detail"])
    except (ValueError, UnicodeDecodeError):
        pass
    error.setdefault("message", "運算失敗。")
    return error


async def _execute(app, job: Job, host: str, authorization: str | None) -> None:
    registry = get_registry()

    def on_start() -> None:
        job.state = STATE_RUNNING
        job.started_at = time.monotonic()

    register_start_hook(job.job_id, on_start)
    try:
        path, _fields = JOB_KINDS[job.kind]
        headers = {"host": host, "x-client-run-id": job.job_id}
        if authorization:
            headers["authorization"] = authorization

        async def run_call():
            parts = [
                FormPart(name=name, data=data, filename=filename)
                for name, (filename, data) in (job.inputs or {}).items()
            ]
            return await call_asgi(app, path=f"/api/v1/{path}", headers=headers, parts=parts)

        response = await run_call()
        registry.release_inputs(job)  # 先釋放輸入，再登記結果，降低記憶體峰值
        if 200 <= response.status < 300:
            job.result = response.body
            job.result_headers = {
                key: value
                for key, value in ((k.lower(), v) for k, v in response.headers)
                if key in _KEPT_RESULT_HEADERS
            }
            job.run_id = job.result_headers.get("x-run-id")
            registry.finish_job(job, STATE_DONE)
        else:
            job.error = _error_from_response(response.status, bytes(response.body))
            registry.finish_job(job, STATE_CANCELLED if response.status == 499 else STATE_FAILED)
    except asyncio.CancelledError:
        job.error = {"http_status": 499, "error_code": "ERR_CANCELLED", "message": "伺服器關閉，運算已中止。"}
        registry.finish_job(job, STATE_CANCELLED)
        raise
    except Exception as exc:  # noqa: BLE001 — 背景工作不得讓例外消失在無人處理的 task 裡
        job.error = {"http_status": 500, "error_code": "ERR_INTERNAL", "message": f"運算失敗：{exc}"}
        registry.finish_job(job, STATE_FAILED)
    finally:
        unregister_start_hook(job.job_id)


def _status_body(job: Job) -> dict:
    registry = get_registry()
    now = time.monotonic()
    body: dict = {
        "job_id": job.job_id,
        "kind": job.kind,
        "state": job.state,
        "queue_position": registry.queue_position(job),
        "elapsed_seconds": round((job.finished_at or now) - job.created_at, 1),
    }
    if job.state == STATE_DONE and job.result is not None:
        body["result_size"] = len(job.result)
        body["run_id"] = job.run_id
    if job.error is not None:
        body["error"] = job.error
    return body


@router.post("/jobs/{kind}", status_code=202)
async def submit_job(kind: str, request: Request):
    spec = JOB_KINDS.get(kind)
    if spec is None:
        raise PetsError("ERR_NOT_FOUND", f"沒有這種任務：{kind}。可用：{'、'.join(JOB_KINDS)}。")
    _path, file_fields = spec
    registry = get_registry()
    owner = _owner(request)

    handle = request.headers.get("x-client-run-id", "").strip()
    job_id = handle if _HANDLE_PATTERN.match(handle) else uuid.uuid4().hex
    existing = registry.jobs.get(job_id)
    if existing is not None:
        # 同一帳號重送同一個編號：回傳既有任務，不重複建立（重試安全）
        if existing.owner == owner:
            return _status_body(existing)
        raise PetsError("ERR_BAD_REQUEST", "這個任務編號已被使用，請換一個。")

    form = await request.form()
    allowed = {"config", *file_fields, *(f"{field}_upload_id" for field in file_fields)}
    unexpected = sorted({key for key in form.keys() if key not in allowed})
    if unexpected:
        raise PetsError("ERR_BAD_REQUEST", f"非同步任務不支援這些欄位：{'、'.join(unexpected)}。")

    config = form.get("config")
    if not isinstance(config, UploadFile):
        raise PetsError("ERR_BAD_REQUEST", "缺少設定檔（config）。")
    config_bytes = await config.read()

    inputs: dict[str, tuple[str, bytes | bytearray]] = {}
    reserved = 0
    try:
        for field in file_fields:
            upload_id = form.get(f"{field}_upload_id")
            direct = form.get(field)
            if upload_id and direct is not None:
                raise PetsError("ERR_BAD_REQUEST", f"{field} 只能擇一：直接上傳，或引用 {field}_upload_id。")
            if upload_id:
                name, data = registry.take_upload(str(upload_id), owner)
                reserved += len(data)
            elif isinstance(direct, UploadFile):
                data = await direct.read()
                name = direct.filename or field
            else:
                raise PetsError("ERR_BAD_REQUEST", f"缺少資料檔（{field} 或 {field}_upload_id）。")
            inputs[field] = (name, data)
        inputs["config"] = (config.filename or "config.json", config_bytes)
        job = registry.create_job(job_id, owner, _username(request), kind, inputs, reserved)
    except Exception:
        # 提交失敗：取走的上傳不會再有人用，歸還額度
        if reserved:
            registry.release_bytes(reserved)
        raise

    host = request.headers.get("host", "localhost")
    job.task = asyncio.create_task(_execute(request.app, job, host, request.headers.get("authorization")))
    return _status_body(job)


@router.get("/jobs/{job_id}")
async def job_status(job_id: str, request: Request):
    registry = get_registry()
    registry.sweep()
    return _status_body(registry.get_job(job_id, _owner(request)))


_RANGE_PATTERN = re.compile(r"^bytes=(\d*)-(\d*)$")


def _parse_range(header: str, total: int) -> tuple[int, int] | None:
    """解析單一範圍；回傳 (start, end)（含）。格式不認得回 None（當作沒帶 Range）；超出回 ValueError。"""
    match = _RANGE_PATTERN.match(header.strip())
    if not match:
        return None
    first, last = match.groups()
    if first == "" and last == "":
        return None
    if first == "":  # 尾端 N 個位元組
        length = int(last)
        if length == 0:
            raise ValueError("empty suffix")
        return max(0, total - length), total - 1
    start = int(first)
    end = int(last) if last != "" else total - 1
    if start >= total or start > end:
        raise ValueError("unsatisfiable")
    return start, min(end, total - 1)


@router.get("/jobs/{job_id}/result")
async def job_result(job_id: str, request: Request):
    registry = get_registry()
    job = registry.get_job(job_id, _owner(request))
    if job.state != STATE_DONE or job.result is None:
        if job.state in (STATE_QUEUED, STATE_RUNNING):
            raise PetsError("ERR_JOB_NOT_READY", "運算還沒完成，請稍後再取結果。")
        raise PetsError("ERR_JOB_NOT_FOUND", "這個任務沒有可下載的結果（已失敗、被取消或已釋放）。")

    registry.touch(job)  # 滑動期限：下載進行中不會因固定保留期限而被清掉
    result = job.result
    total = len(result)
    media_type = job.result_headers.get("content-type", "application/octet-stream")
    headers = {key: value for key, value in job.result_headers.items() if key != "content-type"}
    headers["Accept-Ranges"] = "bytes"

    range_header = request.headers.get("range")
    if range_header:
        try:
            bounds = _parse_range(range_header, total)
        except ValueError:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{total}", "Accept-Ranges": "bytes"})
        if bounds is not None:
            start, end = bounds
            headers["Content-Range"] = f"bytes {start}-{end}/{total}"
            if end >= total - 1:
                registry.mark_downloaded(job)
            return Response(
                content=bytes(memoryview(result)[start:end + 1]),
                status_code=206,
                media_type=media_type,
                headers=headers,
            )

    def stream():
        view = memoryview(result)
        for offset in range(0, total, 1024 * 1024):
            yield bytes(view[offset:offset + 1024 * 1024])
        registry.mark_downloaded(job)

    headers["Content-Length"] = str(total)
    return StreamingResponse(stream(), media_type=media_type, headers=headers)


@router.delete("/jobs/{job_id}", status_code=204)
async def delete_job(job_id: str, request: Request):
    registry = get_registry()
    job = registry.get_job(job_id, _owner(request))
    if job.state in (STATE_QUEUED, STATE_RUNNING):
        cancel_run(job.job_id, _username(request))
    registry.discard(job)
    return Response(status_code=204)

