"""在行程內以 ASGI 直接呼叫自己的應用程式（★ 2026-12-01，非同步任務用）。

非同步任務要重用既有的六個處理端點（preprocess／k-anonymity／dp／三個 risk），而不是複製或重構它們：
審計紀錄、系統日誌、X-Run-Id、上傳上限、回應標頭、錯誤格式因此與同步路徑完全一致。

做法：組一份 multipart/form-data 請求，用 ASGI 的 receive／send 直接餵給 FastAPI 應用程式（含全部中介層），
把回應收進記憶體。不使用 httpx（它只是測試相依，不在執行期相依內）。
資料以 1 MiB 為單位分段送進 receive，不先串成一整份，避免多出一份完整副本。
"""
import asyncio
import uuid
from dataclasses import dataclass, field

CHUNK = 1024 * 1024


@dataclass
class FormPart:
    name: str
    data: bytes | bytearray
    filename: str | None = None
    content_type: str = "application/octet-stream"


@dataclass
class AsgiResponse:
    status: int = 500
    headers: list[tuple[str, str]] = field(default_factory=list)
    body: bytearray = field(default_factory=bytearray)

    def header(self, name: str) -> str | None:
        lowered = name.lower()
        for key, value in self.headers:
            if key.lower() == lowered:
                return value
        return None


def _part_header(boundary: str, part: FormPart) -> bytes:
    disposition = f'form-data; name="{part.name}"'
    if part.filename is not None:
        safe_name = part.filename.replace('"', "%22").replace("\r", "").replace("\n", "")
        disposition += f'; filename="{safe_name}"'
    lines = [f"--{boundary}", f"Content-Disposition: {disposition}"]
    if part.filename is not None:
        lines.append(f"Content-Type: {part.content_type}")
    return ("\r\n".join(lines) + "\r\n\r\n").encode("utf-8")


def _body_length(boundary: str, parts: list[FormPart]) -> int:
    total = 0
    for part in parts:
        total += len(_part_header(boundary, part)) + len(part.data) + 2
    return total + len(f"--{boundary}--\r\n".encode())


def _body_chunks(boundary: str, parts: list[FormPart]):
    for part in parts:
        yield _part_header(boundary, part)
        data = memoryview(part.data)
        for offset in range(0, len(data), CHUNK):
            yield bytes(data[offset:offset + CHUNK])
        yield b"\r\n"
    yield f"--{boundary}--\r\n".encode()


async def call_asgi(
    app,
    *,
    path: str,
    headers: dict[str, str],
    parts: list[FormPart],
    method: str = "POST",
) -> AsgiResponse:
    """以 multipart 表單呼叫 app 的 path，回傳狀態碼、標頭與完整回應本文。"""
    boundary = "----openpets" + uuid.uuid4().hex
    body_iter = iter(_body_chunks(boundary, parts))
    upcoming = next(body_iter, None)
    done = asyncio.Event()
    response = AsgiResponse()

    request_headers = [
        (key.lower().encode("latin-1"), value.encode("latin-1"))
        for key, value in headers.items()
        if value is not None
    ]
    request_headers.append((b"content-type", f"multipart/form-data; boundary={boundary}".encode()))
    request_headers.append((b"content-length", str(_body_length(boundary, parts)).encode()))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "root_path": "",
        "headers": request_headers,
        "client": ("127.0.0.1", 0),
        "server": ("openpets", 80),
        "state": {},
    }

    async def receive():
        nonlocal upcoming
        if upcoming is None:
            # 本文送完後，等回應結束才回報斷線，避免斷線偵測（compute._watch_disconnect）提早觸發
            await done.wait()
            return {"type": "http.disconnect"}
        current = upcoming
        upcoming = next(body_iter, None)
        return {"type": "http.request", "body": current, "more_body": upcoming is not None}

    async def send(message):
        if message["type"] == "http.response.start":
            response.status = message["status"]
            response.headers = [
                (key.decode("latin-1"), value.decode("latin-1")) for key, value in message.get("headers", [])
            ]
        elif message["type"] == "http.response.body":
            response.body.extend(message.get("body", b""))
            if not message.get("more_body", False):
                done.set()

    try:
        await app(scope, receive, send)
    finally:
        done.set()
    return response
