"""首次登入強制變更密碼：API 整合測試。

規格見 docs/requirements/force-password-change.md。
"""
import json

import pytest

from app.governance.audit import AuditLogger

BASE = "/api/v1"
TEMP_PASSWORD = "temp-pass-1"


@pytest.fixture
def audit_path(monkeypatch, tmp_path):
    """把稽核日誌換成測試專屬檔案，供斷言事件內容"""
    path = tmp_path / "audit_force_change.jsonl"
    monkeypatch.setattr("app.governance.audit._audit_logger", AuditLogger(log_path=str(path)))
    return path


def _entries(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def _login_raw(client, username, password):
    return client.post(f"{BASE}/auth/login", json={"username": username, "password": password})


def _create_pending(client, admin_headers, username="temp", **extra):
    resp = client.post(
        f"{BASE}/users",
        json={"username": username, "password": TEMP_PASSWORD, "role": "user", **extra},
        headers=admin_headers,
    )
    assert resp.status_code == 201, resp.text
    return resp


def _pending_session(client, login, username="temp"):
    """以管理員建立帳號並登入該帳號，回傳 (標頭, 登入回應 JSON)"""
    _create_pending(client, login(), username)
    resp = _login_raw(client, username, TEMP_PASSWORD)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    return {"Authorization": f"Bearer {body['access_token']}"}, body


def _assert_blocked(resp):
    assert resp.status_code == 403, resp.text
    assert resp.json()["error_code"] == "ERR_PASSWORD_CHANGE_REQUIRED"


# ──────────────────────────────────────────────────────────────
# 設旗標
# ──────────────────────────────────────────────────────────────
def test_admin_created_user_is_pending_and_login_reports_it(client, api_auth, login):
    resp = _create_pending(client, login())
    assert resp.json()["must_change_password"] is True
    body = _login_raw(client, "temp", TEMP_PASSWORD).json()
    assert body["must_change_password"] is True


def test_existing_accounts_unaffected(client, api_auth, login):
    """既有帳號（旗標 0）行為不變：登入回應為 false，一般端點照常使用"""
    resp = _login_raw(client, "user", "user123")
    assert resp.json()["must_change_password"] is False
    headers = {"Authorization": f"Bearer {resp.json()['access_token']}"}
    assert client.get(f"{BASE}/preferences", headers=headers).status_code == 200


def test_create_user_can_opt_out_explicitly(client, api_auth, login, audit_path):
    _create_pending(client, login(), "svc", must_change_password=False)
    body = _login_raw(client, "svc", TEMP_PASSWORD).json()
    assert body["must_change_password"] is False
    headers = {"Authorization": f"Bearer {body['access_token']}"}
    assert client.get(f"{BASE}/preferences", headers=headers).status_code == 200
    created = [e for e in _entries(audit_path) if e["operation"] == "create_user"]
    assert created[0]["parameters"]["must_change_password"] is False  # 例外可被事後查核


# ──────────────────────────────────────────────────────────────
# 閘門
# ──────────────────────────────────────────────────────────────
def test_pending_user_blocked_from_other_endpoints(client, api_auth, login, real_processing_auth):
    headers, _ = _pending_session(client, login)
    _assert_blocked(client.get(f"{BASE}/preferences", headers=headers))
    _assert_blocked(client.put(f"{BASE}/preferences", json={"theme": "dark"}, headers=headers))
    _assert_blocked(client.get(f"{BASE}/history", headers=headers))
    _assert_blocked(client.post(f"{BASE}/preprocess", headers=headers))  # 處理端點：閘門先於請求驗證
    _assert_blocked(client.get(f"{BASE}/users", headers=headers))  # 管理端點亦同（含 require_role）


def test_pending_admin_blocked_from_user_management(client, api_auth, login):
    """API 建立的管理員同樣適用：待變更前不得管理帳號"""
    client.post(
        f"{BASE}/users",
        json={"username": "admin2", "password": TEMP_PASSWORD, "role": "admin"},
        headers=login(),
    )
    token = _login_raw(client, "admin2", TEMP_PASSWORD).json()["access_token"]
    _assert_blocked(client.get(f"{BASE}/users", headers={"Authorization": f"Bearer {token}"}))


def test_pending_user_can_refresh_and_logout(client, api_auth, login):
    _, body = _pending_session(client, login)
    refreshed = client.post(f"{BASE}/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert refreshed.status_code == 200
    assert refreshed.json()["must_change_password"] is True  # 重新整理頁面後前端靠這個回到變更畫面
    logout = client.post(f"{BASE}/auth/logout", json={"refresh_token": refreshed.json()["refresh_token"]})
    assert logout.status_code == 200


def test_public_settings_unaffected(client, api_auth):
    assert client.get(f"{BASE}/settings").status_code == 200


# ──────────────────────────────────────────────────────────────
# 變更完成
# ──────────────────────────────────────────────────────────────
def test_change_password_clears_flag_without_relogin(client, api_auth, login, audit_path):
    headers, body = _pending_session(client, login)
    resp = client.patch(
        f"{BASE}/auth/password",
        json={
            "current_password": TEMP_PASSWORD,
            "new_password": "brand-new-pass",
            "refresh_token": body["refresh_token"],
        },
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    # 同一個 access token 立即可用其他端點
    assert client.get(f"{BASE}/preferences", headers=headers).status_code == 200
    assert _login_raw(client, "temp", "brand-new-pass").json()["must_change_password"] is False

    changed = [e for e in _entries(audit_path) if e["operation"] == "change_password"]
    assert changed[-1]["status"] == "success"
    assert changed[-1]["parameters"] == {"forced": True}
    assert changed[-1]["user"] == "temp"


def test_same_new_password_rejected_and_stays_pending(client, api_auth, login):
    headers, _ = _pending_session(client, login)
    resp = client.patch(
        f"{BASE}/auth/password",
        json={"current_password": TEMP_PASSWORD, "new_password": TEMP_PASSWORD},
        headers=headers,
    )
    assert resp.status_code == 400
    _assert_blocked(client.get(f"{BASE}/preferences", headers=headers))


def test_policy_violation_rejected_and_stays_pending(client, api_auth, login, monkeypatch):
    headers, _ = _pending_session(client, login)
    monkeypatch.setenv("OPEN_PETS_PASSWORD_MIN_LENGTH", "30")
    resp = client.patch(
        f"{BASE}/auth/password",
        json={"current_password": TEMP_PASSWORD, "new_password": "short-but-different"},
        headers=headers,
    )
    assert resp.status_code == 400
    _assert_blocked(client.get(f"{BASE}/preferences", headers=headers))


def test_wrong_current_password_keeps_pending(client, api_auth, login):
    headers, _ = _pending_session(client, login)
    resp = client.patch(
        f"{BASE}/auth/password",
        json={"current_password": "wrong", "new_password": "brand-new-pass"},
        headers=headers,
    )
    assert resp.status_code == 401
    _assert_blocked(client.get(f"{BASE}/preferences", headers=headers))


def test_ordinary_password_change_not_marked_forced(client, api_auth, login, audit_path):
    headers = login("user", "user123")
    client.patch(
        f"{BASE}/auth/password",
        json={"current_password": "user123", "new_password": "another-pass-9"},
        headers=headers,
    )
    changed = [e for e in _entries(audit_path) if e["operation"] == "change_password"]
    assert changed[-1]["parameters"] == {}


# ──────────────────────────────────────────────────────────────
# 管理員重設
# ──────────────────────────────────────────────────────────────
def test_reset_password_marks_pending_and_blocks_live_token(client, api_auth, login, audit_path):
    admin = login()
    user_headers = login("user", "user123")
    assert client.get(f"{BASE}/preferences", headers=user_headers).status_code == 200

    resp = client.post(
        f"{BASE}/users/user/reset-password", json={"new_password": "reset-pass-1"}, headers=admin
    )
    assert resp.status_code == 200
    # 重設前簽出的 access token 仍有效，但旗標每次從資料庫重讀 → 立即受限
    _assert_blocked(client.get(f"{BASE}/preferences", headers=user_headers))
    assert _login_raw(client, "user", "reset-pass-1").json()["must_change_password"] is True

    resets = [e for e in _entries(audit_path) if e["operation"] == "reset_password"]
    assert resets[-1]["parameters"] == {"target": "user", "must_change_password": True}


def test_reset_password_can_opt_out(client, api_auth, login):
    resp = client.post(
        f"{BASE}/users/user/reset-password",
        json={"new_password": "reset-pass-1", "must_change_password": False},
        headers=login(),
    )
    assert resp.status_code == 200
    assert _login_raw(client, "user", "reset-pass-1").json()["must_change_password"] is False


# ──────────────────────────────────────────────────────────────
# 清單與稽核
# ──────────────────────────────────────────────────────────────
def test_user_list_shows_pending_flag(client, api_auth, login):
    admin = login()
    _create_pending(client, admin)
    users = {u["username"]: u for u in client.get(f"{BASE}/users", headers=admin).json()["users"]}
    assert users["temp"]["must_change_password"] is True
    assert users["user"]["must_change_password"] is False


def test_audit_records_pending_login_and_never_contains_passwords(client, api_auth, login, audit_path):
    admin = login()
    _create_pending(client, admin)
    _login_raw(client, "temp", TEMP_PASSWORD)
    entries = _entries(audit_path)
    pending_login = [e for e in entries if e["operation"] == "login" and e.get("user") == "temp"]
    assert pending_login[0]["parameters"]["must_change_password"] is True
    # 一般登入不加欄位，維持既有紀錄形狀
    normal_login = [e for e in entries if e["operation"] == "login" and e.get("user") == "admin"]
    assert "must_change_password" not in normal_login[0]["parameters"]
    assert TEMP_PASSWORD not in audit_path.read_text(encoding="utf-8")
