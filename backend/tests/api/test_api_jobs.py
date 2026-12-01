"""★ 2026-12-01：非同步任務與分塊上傳（app.api.jobs_router、app.core.jobs、app.api.asgi_call）

涵蓋：
  - 完整流程：POST /jobs/dp → 輪詢 → GET result，輸出與同步 /dp 的格式一致，帶預算報告與 X-Run-Id
  - 分塊上傳：切塊、重送、缺塊、長度不符、完成後以 upload_id 引用
  - 取消：DELETE 設起取消旗標，任務轉 cancelled
  - 失敗：設定檔錯誤時狀態端點帶回與同步端點相同的 error_code
  - 擁有者隔離（他人的任務／上傳回 404）、重送同一編號不重複建立
  - Range 分段下載、416、不支援的欄位、佇列與記憶體額度
"""
import asyncio
import json
import time
import uuid

import httpx
import pytest
from fastapi import Request

from app.api import deid_router
from app.api.processing_guard import require_processing_user
from app.api.server import app
from app.core import jobs as jobs_module
from app.core.cancellation import check_cancelled

DP_BUDGETS = {
    "column_budgets": {
        "年齡": {"type": "continuous", "epsilon_budget": 0.5, "delta_budget": 0.0, "sensitivity": 30.0},
    }
}


@pytest.fixture(autouse=True)
def _clean_registry():
    jobs_module.get_registry().reset()
    yield
    jobs_module.get_registry().reset()


def _config(payload):
    return ("config.json", payload, "application/json")


async def _wait_state(http, job_id, wanted, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body = (await http.get(f"/api/v1/jobs/{job_id}")).json()
        if body["state"] in wanted:
            return body
        await asyncio.sleep(0.05)
    raise AssertionError(f"任務 {job_id} 沒有在 {timeout} 秒內進入 {wanted}：{body}")


def _run(coro):
    return asyncio.run(coro)


def _client():
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", timeout=60)


def test_dp_job_end_to_end_matches_sync_endpoint(sample_csv_bytes, bundle):
    config = bundle(differential_privacy=DP_BUDGETS)

    async def scenario():
        async with _client() as http:
            job_id = uuid.uuid4().hex
            submitted = await http.post(
                "/api/v1/jobs/dp",
                files={"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(config)},
                headers={"X-Client-Run-Id": job_id},
            )
            assert submitted.status_code == 202
            assert submitted.json()["job_id"] == job_id
            done = await _wait_state(http, job_id, {"done", "failed"})
            assert done["state"] == "done", done
            assert done["result_size"] > 0 and done["run_id"]

            result = await http.get(f"/api/v1/jobs/{job_id}/result")
            sync = await http.post(
                "/api/v1/dp", files={"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(config)}
            )
            return result, sync, done

    result, sync, done = _run(scenario())
    assert result.status_code == 200
    assert result.headers["x-run-id"] == done["run_id"]
    assert "attachment" in result.headers["content-disposition"] and "dp_data.csv" in result.headers["content-disposition"]
    budget = json.loads(result.headers["x-budget-report"])
    assert budget["consumed_epsilon"] == json.loads(sync.headers["x-budget-report"])["consumed_epsilon"]
    # 加噪結果每次不同，只比欄位與列數
    assert result.content.splitlines()[0] == sync.content.splitlines()[0]
    assert len(result.content.splitlines()) == len(sync.content.splitlines())


def test_k_anonymity_job_output_is_byte_identical_to_sync(sample_csv_bytes, kanon_bundle):
    async def scenario():
        async with _client() as http:
            files = {"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)}
            submitted = await http.post("/api/v1/jobs/k-anonymity", files=files)
            job_id = submitted.json()["job_id"]
            assert (await _wait_state(http, job_id, {"done", "failed"}))["state"] == "done"
            result = await http.get(f"/api/v1/jobs/{job_id}/result")
            sync = await http.post("/api/v1/k-anonymity", files=files)
            return result, sync

    result, sync = _run(scenario())
    assert result.content == sync.content  # K-匿名是確定性的：非同步路徑的輸出逐位元組相同
    assert json.loads(result.headers["x-quality-report"]) == json.loads(sync.headers["x-quality-report"])


def test_risk_job_returns_json_report(sample_csv_bytes, bundle):
    config = bundle(
        risk_attacks={
            "n_iter": 20,
            "columns": {
                "年齡": {"role": "quasi_identifier", "type": "numeric"},
                "地區": {"role": "quasi_identifier", "type": "categorical"},
                "疾病": {"role": "sensitive", "type": "categorical"},
            },
        },
        k_anonymity={
            "k": 2,
            "columns": {
                "年齡": {"role": "quasi_identifier", "type": "numeric"},
                "疾病": {"role": "sensitive", "type": "categorical"},
            },
            "generalization_hierarchies": {"年齡": {"rounding": 10}},
        },
    )

    async def scenario():
        async with _client() as http:
            submitted = await http.post(
                "/api/v1/jobs/risk-k-anonymity",
                files={"original": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(config)},
            )
            assert submitted.status_code == 202, submitted.text
            job_id = submitted.json()["job_id"]
            done = await _wait_state(http, job_id, {"done", "failed"})
            assert done["state"] == "done", done
            return await http.get(f"/api/v1/jobs/{job_id}/result")

    result = _run(scenario())
    body = result.json()
    assert "singling_out_risk" in body and "linkability_risk" in body


def test_chunked_upload_then_job(sample_csv_bytes, bundle, monkeypatch):
    monkeypatch.setenv(jobs_module.CHUNK_MB_ENV, "1")
    monkeypatch.setattr(jobs_module, "get_chunk_bytes", lambda: 64)  # 小資料也切成多塊
    config = bundle(differential_privacy=DP_BUDGETS)

    async def scenario():
        async with _client() as http:
            created = await http.post("/api/v1/uploads", json={"size": len(sample_csv_bytes), "filename": "data.csv"})
            assert created.status_code == 201
            upload = created.json()
            chunk = upload["chunk_bytes"]
            total = upload["total_chunks"]
            assert total == -(-len(sample_csv_bytes) // chunk) and total > 1
            for index in range(total):
                piece = sample_csv_bytes[index * chunk:(index + 1) * chunk]
                put = await http.put(f"/api/v1/uploads/{upload['upload_id']}/chunks/{index}", content=piece)
                assert put.status_code == 204
            # 重送同一塊（冪等）
            put = await http.put(f"/api/v1/uploads/{upload['upload_id']}/chunks/0", content=sample_csv_bytes[:chunk])
            assert put.status_code == 204
            complete = await http.post(f"/api/v1/uploads/{upload['upload_id']}/complete", json={"total_chunks": total})
            assert complete.json()["size"] == len(sample_csv_bytes)

            submitted = await http.post(
                "/api/v1/jobs/dp",
                data={"file_upload_id": upload["upload_id"]},
                files={"config": _config(config)},
            )
            assert submitted.status_code == 202, submitted.text
            job_id = submitted.json()["job_id"]
            done = await _wait_state(http, job_id, {"done", "failed"})
            return done, await http.get(f"/api/v1/jobs/{job_id}/result")

    done, result = _run(scenario())
    assert done["state"] == "done", done
    assert result.content.startswith("姓名".encode("utf-8")) or b"," in result.content.splitlines()[0]


def test_upload_validation(monkeypatch):
    monkeypatch.setattr(jobs_module, "get_chunk_bytes", lambda: 4)

    async def scenario():
        async with _client() as http:
            upload = (await http.post("/api/v1/uploads", json={"size": 10, "filename": "x.csv"})).json()
            uid = upload["upload_id"]
            assert upload["total_chunks"] == 3
            # 塊長度不對、編號超出
            bad_len = await http.put(f"/api/v1/uploads/{uid}/chunks/0", content=b"abc")
            assert bad_len.status_code == 422 or bad_len.status_code == 400
            out_of_range = await http.put(f"/api/v1/uploads/{uid}/chunks/9", content=b"abcd")
            assert out_of_range.status_code == 400
            await http.put(f"/api/v1/uploads/{uid}/chunks/0", content=b"abcd")
            await http.put(f"/api/v1/uploads/{uid}/chunks/1", content=b"abcd")
            # 缺最後一塊
            incomplete = await http.post(f"/api/v1/uploads/{uid}/complete", json={"total_chunks": 3})
            assert incomplete.status_code == 400
            assert incomplete.json()["error_code"] == "ERR_UPLOAD_INCOMPLETE"
            # 沒完成就引用
            submitted = await http.post(
                "/api/v1/jobs/dp", data={"file_upload_id": uid}, files={"config": _config(b"{}")}
            )
            assert submitted.status_code == 400
            # 宣告大小為 0 或超過上限
            assert (await http.post("/api/v1/uploads", json={"size": 0})).status_code in (400, 422)
            return uid

    _run(scenario())


def test_failed_job_carries_same_error_as_sync_endpoint(sample_csv_bytes, bundle):
    bad = bundle(differential_privacy={"column_budgets": {"不存在的欄位": {"type": "continuous", "epsilon_budget": 0.5, "sensitivity": 1.0}}})

    async def scenario():
        async with _client() as http:
            files = {"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(bad)}
            job_id = (await http.post("/api/v1/jobs/dp", files=files)).json()["job_id"]
            failed = await _wait_state(http, job_id, {"done", "failed"})
            sync = await http.post("/api/v1/dp", files=files)
            result = await http.get(f"/api/v1/jobs/{job_id}/result")
            return failed, sync, result

    failed, sync, result = _run(scenario())
    assert failed["state"] == "failed"
    assert failed["error"]["http_status"] == sync.status_code
    assert failed["error"]["error_code"] == sync.json()["error_code"]
    assert result.status_code == 404  # 失敗的任務沒有結果可下載


def test_cancel_job_stops_computation(sample_csv_bytes, kanon_bundle, monkeypatch):
    real_engine = deid_router.run_k_anonymity

    def slow(*args, **kwargs):
        for _ in range(200):
            check_cancelled()
            time.sleep(0.05)
        return real_engine(*args, **kwargs)

    monkeypatch.setattr(deid_router, "run_k_anonymity", slow)

    async def scenario():
        async with _client() as http:
            job_id = uuid.uuid4().hex
            await http.post(
                "/api/v1/jobs/k-anonymity",
                files={"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)},
                headers={"X-Client-Run-Id": job_id},
            )
            await _wait_state(http, job_id, {"running"})
            started = time.monotonic()
            deleted = await http.delete(f"/api/v1/jobs/{job_id}")
            assert deleted.status_code == 204
            # 取消後任務在下一個斷點停下並被移除，運算名額釋放
            for _ in range(100):
                if (await http.get(f"/api/v1/jobs/{job_id}")).status_code == 404:
                    break
                await asyncio.sleep(0.05)
            return time.monotonic() - started

    assert _run(scenario()) < 5


def test_jobs_are_isolated_between_users(sample_csv_bytes, kanon_bundle):
    def as_user(name):
        def _user(request: Request):
            request.state.processing_user = name
            return {"username": name, "role": "user", "is_active": True}
        app.dependency_overrides[require_processing_user] = _user

    async def scenario():
        async with _client() as http:
            as_user("alice")
            job_id = (await http.post(
                "/api/v1/jobs/k-anonymity",
                files={"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)},
            )).json()["job_id"]
            await _wait_state(http, job_id, {"done", "failed"})
            upload = (await http.post("/api/v1/uploads", json={"size": 5})).json()
            as_user("mallory")
            return [
                (await http.get(f"/api/v1/jobs/{job_id}")).status_code,
                (await http.get(f"/api/v1/jobs/{job_id}/result")).status_code,
                (await http.delete(f"/api/v1/jobs/{job_id}")).status_code,
                (await http.put(f"/api/v1/uploads/{upload['upload_id']}/chunks/0", content=b"12345")).status_code,
            ]

    # 非本人一律當作不存在
    assert _run(scenario()) == [404, 404, 404, 404]


def test_resubmitting_same_id_does_not_create_second_job(sample_csv_bytes, kanon_bundle):
    async def scenario():
        async with _client() as http:
            job_id = uuid.uuid4().hex
            files = {"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)}
            first = await http.post("/api/v1/jobs/k-anonymity", files=files, headers={"X-Client-Run-Id": job_id})
            second = await http.post("/api/v1/jobs/k-anonymity", files=files, headers={"X-Client-Run-Id": job_id})
            await _wait_state(http, job_id, {"done", "failed"})
            return first.json()["job_id"], second.status_code, second.json()["job_id"], len(jobs_module.get_registry().jobs)

    first_id, second_status, second_id, count = _run(scenario())
    assert second_status == 202 and first_id == second_id and count == 1


def test_range_download_and_release(sample_csv_bytes, kanon_bundle):
    async def scenario():
        async with _client() as http:
            files = {"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)}
            job_id = (await http.post("/api/v1/jobs/k-anonymity", files=files)).json()["job_id"]
            done = await _wait_state(http, job_id, {"done"})
            total = done["result_size"]
            full = await http.get(f"/api/v1/jobs/{job_id}/result")
            first = await http.get(f"/api/v1/jobs/{job_id}/result", headers={"Range": "bytes=0-9"})
            tail = await http.get(f"/api/v1/jobs/{job_id}/result", headers={"Range": f"bytes=10-{total - 1}"})
            suffix = await http.get(f"/api/v1/jobs/{job_id}/result", headers={"Range": "bytes=-5"})
            beyond = await http.get(f"/api/v1/jobs/{job_id}/result", headers={"Range": f"bytes={total + 5}-"})
            return full, first, tail, suffix, beyond, total

    full, first, tail, suffix, beyond, total = _run(scenario())
    assert full.status_code == 200 and full.headers["accept-ranges"] == "bytes"
    assert first.status_code == 206 and first.headers["content-range"] == f"bytes 0-9/{total}"
    assert first.content + tail.content == full.content
    assert suffix.status_code == 206 and suffix.content == full.content[-5:]
    assert beyond.status_code == 416
    for part in (first, tail):
        assert "x-quality-report" in part.headers and part.headers["content-disposition"]


def test_result_not_ready_and_unknown_kind(sample_csv_bytes, kanon_bundle, monkeypatch):
    real_engine = deid_router.run_k_anonymity

    def slow(*args, **kwargs):
        time.sleep(0.6)
        return real_engine(*args, **kwargs)

    monkeypatch.setattr(deid_router, "run_k_anonymity", slow)

    async def scenario():
        async with _client() as http:
            job_id = (await http.post(
                "/api/v1/jobs/k-anonymity",
                files={"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)},
            )).json()["job_id"]
            early = await http.get(f"/api/v1/jobs/{job_id}/result")
            unknown = await http.post("/api/v1/jobs/nope", files={"config": _config(b"{}")})
            await _wait_state(http, job_id, {"done", "failed"})
            return early, unknown

    early, unknown = _run(scenario())
    assert early.status_code == 409 and early.json()["error_code"] == "ERR_JOB_NOT_READY"
    assert unknown.status_code == 404


def test_rejects_source_field_and_missing_parts(kanon_bundle):
    async def scenario():
        async with _client() as http:
            with_source = await http.post(
                "/api/v1/jobs/dp", data={"source": "sqlite:////etc/x.db"}, files={"config": _config(kanon_bundle)}
            )
            no_config = await http.post("/api/v1/jobs/dp", files={"file": ("d.csv", b"a\n1\n", "text/csv")})
            no_file = await http.post("/api/v1/jobs/dp", files={"config": _config(kanon_bundle)})
            return with_source.status_code, no_config.status_code, no_file.status_code

    assert _run(scenario()) == (400, 400, 400)


def test_memory_quota_and_per_user_limit(monkeypatch, sample_csv_bytes, kanon_bundle):
    async def scenario():
        async with _client() as http:
            monkeypatch.setattr(jobs_module, "get_memory_limit_bytes", lambda: 100)
            too_big = await http.post("/api/v1/uploads", json={"size": 101})
            ok = await http.post("/api/v1/uploads", json={"size": 100})
            second = await http.post("/api/v1/uploads", json={"size": 1})
            return too_big.status_code, ok.status_code, second.status_code, second.json()["error_code"]

    status_big, status_ok, status_second, code = _run(scenario())
    assert (status_big, status_ok, status_second, code) == (429, 201, 429, "ERR_BUSY")


def test_expired_jobs_are_swept(sample_csv_bytes, kanon_bundle, monkeypatch):
    async def scenario():
        async with _client() as http:
            job_id = (await http.post(
                "/api/v1/jobs/k-anonymity",
                files={"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)},
            )).json()["job_id"]
            await _wait_state(http, job_id, {"done"})
            registry = jobs_module.get_registry()
            assert registry.reserved_bytes > 0
            registry.jobs[job_id].expires_at = time.monotonic() - 1
            gone = await http.get(f"/api/v1/jobs/{job_id}")
            return gone.status_code, registry.reserved_bytes

    status, reserved = _run(scenario())
    assert status == 404 and reserved == 0  # 過期即釋放記憶體額度


def test_settings_advertise_async_capability(client):
    body = client.get("/api/v1/settings").json()
    assert body["async_jobs"] is True and body["async_chunk_mb"] >= 1


def test_retention_slides_while_downloading_and_is_short_after_full_download(sample_csv_bytes, kanon_bundle, monkeypatch):
    """慢速下載大結果時，保留期限隨每次下載往後延；最後一段送出後才改為短期限釋放。"""
    async def scenario():
        async with _client() as http:
            job_id = (await http.post(
                "/api/v1/jobs/k-anonymity",
                files={"file": ("data.csv", sample_csv_bytes, "text/csv"), "config": _config(kanon_bundle)},
            )).json()["job_id"]
            done = await _wait_state(http, job_id, {"done"})
            registry = jobs_module.get_registry()
            job = registry.jobs[job_id]
            # 假裝快到期了：下載一段應把期限延長到「現在＋保留期限」
            job.expires_at = time.monotonic() + 1
            first = await http.get(f"/api/v1/jobs/{job_id}/result", headers={"Range": "bytes=0-9"})
            extended = job.expires_at - time.monotonic()
            assert first.status_code == 206 and not job.fully_downloaded
            # 最後一段送出：標記為已完整下載，期限縮短為釋放緩衝
            last = await http.get(f"/api/v1/jobs/{job_id}/result", headers={"Range": f"bytes=10-{done['result_size'] - 1}"})
            shortened = job.expires_at - time.monotonic()
            return extended, last.status_code, job.fully_downloaded, shortened

    extended, last_status, fully, shortened = _run(scenario())
    assert extended > jobs_module.get_retention_seconds() - 5
    assert last_status == 206 and fully is True
    assert shortened <= jobs_module.RELEASE_AFTER_DOWNLOAD_SECONDS + 1
