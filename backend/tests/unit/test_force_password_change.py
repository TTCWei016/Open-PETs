"""首次登入強制變更密碼：資料層（AuthManager）單元測試。

規格見 docs/requirements/force-password-change.md。
"""
import sqlite3

import pytest

from app.core.errors import PetsError
from app.governance.auth import AuthManager


def _flag(manager: AuthManager, username: str) -> bool:
    return manager.get_user(username)["must_change_password"]


def test_new_database_has_column_and_defaults_to_false(auth_manager):
    """全新資料庫：欄位存在，函式層預設不強制（維持既有呼叫端行為）"""
    with sqlite3.connect(auth_manager.db_path) as conn:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
    assert "must_change_password" in columns
    assert _flag(auth_manager, "admin") is False
    assert auth_manager.authenticate("admin", "admin123").must_change_password is False


def test_legacy_database_is_migrated_and_existing_accounts_not_forced(tmp_path):
    """舊版資料庫（無此欄位）升級：補上欄位，既有帳號為 0；重複初始化不報錯"""
    db_path = str(tmp_path / "legacy.db")
    first = AuthManager(db_path=db_path)
    first.create_user("old", "old-pass", "user")
    with sqlite3.connect(db_path) as conn:
        # 還原成舊版結構：移除新欄位（SQLite 3.35+ 支援 DROP COLUMN）
        conn.execute("ALTER TABLE users DROP COLUMN must_change_password")
        conn.commit()
        columns = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
    assert "must_change_password" not in columns

    upgraded = AuthManager(db_path=db_path)
    AuthManager(db_path=db_path)  # 冪等：再初始化一次
    assert _flag(upgraded, "old") is False
    assert upgraded.authenticate("old", "old-pass").ok is True


def test_create_user_with_flag(auth_manager):
    auth_manager.create_user("temp", "temp-pass", "user", must_change_password=True)
    assert _flag(auth_manager, "temp") is True
    result = auth_manager.authenticate("temp", "temp-pass")
    assert result.ok is True
    assert result.must_change_password is True


def test_reset_password_sets_or_clears_flag(auth_manager):
    auth_manager.reset_password("user", "new-pass-1", must_change_password=True)
    assert _flag(auth_manager, "user") is True
    auth_manager.reset_password("user", "new-pass-2")
    assert _flag(auth_manager, "user") is False


def test_change_password_clears_flag(auth_manager):
    auth_manager.create_user("temp", "temp-pass", "user", must_change_password=True)
    assert auth_manager.change_password("temp", "temp-pass", "brand-new-pass") is True
    assert _flag(auth_manager, "temp") is False
    assert auth_manager.authenticate("temp", "brand-new-pass").must_change_password is False


def test_same_new_password_keeps_flag(auth_manager):
    """新密碼與目前密碼相同：拋錯且旗標不清"""
    auth_manager.create_user("temp", "temp-pass", "user", must_change_password=True)
    with pytest.raises(PetsError):
        auth_manager.change_password("temp", "temp-pass", "temp-pass")
    assert _flag(auth_manager, "temp") is True


def test_policy_violation_keeps_flag(auth_manager, monkeypatch):
    """新密碼不合規則：拋錯且旗標不清"""
    auth_manager.create_user("temp", "temp-pass", "user", must_change_password=True)
    monkeypatch.setenv("OPEN_PETS_PASSWORD_MIN_LENGTH", "20")
    with pytest.raises(PetsError):
        auth_manager.change_password("temp", "temp-pass", "too-short")
    assert _flag(auth_manager, "temp") is True


def test_wrong_current_password_keeps_flag(auth_manager):
    auth_manager.create_user("temp", "temp-pass", "user", must_change_password=True)
    assert auth_manager.change_password("temp", "not-it", "brand-new-pass") is False
    assert _flag(auth_manager, "temp") is True


def test_list_users_reports_flag(auth_manager):
    auth_manager.create_user("temp", "temp-pass", "user", must_change_password=True)
    by_name = {u["username"]: u for u in auth_manager.list_users()}
    assert by_name["temp"]["must_change_password"] is True
    assert by_name["admin"]["must_change_password"] is False


# ──────────────────────────────────────────────────────────────
# CLI（create-user）與容器管理指令（openpets_server.py）
# ──────────────────────────────────────────────────────────────
def _cli_manager(tmp_path, monkeypatch) -> AuthManager:
    manager = AuthManager(db_path=str(tmp_path / "users.db"))
    monkeypatch.setattr("app.governance.auth._auth_manager", manager)
    return manager


def test_cli_create_user_default_does_not_force(tmp_path, monkeypatch):
    """既有腳本不改也不受影響：預設不強制"""
    from typer.testing import CliRunner

    from app.cli.main import cli

    manager = _cli_manager(tmp_path, monkeypatch)
    result = CliRunner().invoke(cli, ["create-user", "-u", "plain", "-p", "pw123456"])
    assert result.exit_code == 0
    assert _flag(manager, "plain") is False


def test_cli_create_user_require_password_change(tmp_path, monkeypatch):
    from typer.testing import CliRunner

    from app.cli.main import cli

    manager = _cli_manager(tmp_path, monkeypatch)
    result = CliRunner().invoke(
        cli, ["create-user", "-u", "temp", "-p", "pw123456", "--require-password-change"]
    )
    assert result.exit_code == 0
    assert _flag(manager, "temp") is True


@pytest.fixture
def container_script():
    """載入 docker/openpets_server.py（不屬後端套件，以路徑載入）"""
    import importlib.util
    from pathlib import Path

    path = Path(__file__).resolve().parents[3] / "docker" / "openpets_server.py"
    spec = importlib.util.spec_from_file_location("openpets_server_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize(
    "answer, expected", [("", True), ("y", True), ("n", False), ("no", False), ("N", False)]
)
def test_container_reset_password_prompt(
    tmp_path, monkeypatch, container_script, answer, expected
):
    """reset-password：預設（直接按 Enter）要求下次登入變更，回答 n 才略過"""
    manager = _cli_manager(tmp_path, monkeypatch)
    manager.create_user("target", "old-pass", "user")
    answers = iter(["target", answer])
    monkeypatch.setattr("builtins.input", lambda *_: next(answers))
    monkeypatch.setattr(container_script, "prompt_new_password", lambda _min: "new-pass-1")

    assert container_script.reset_password_interactive() == 0
    assert _flag(manager, "target") is expected


@pytest.mark.parametrize("answer, expected", [("", True), ("n", False)])
def test_container_first_user_prompt(tmp_path, monkeypatch, container_script, answer, expected):
    """建立管理員後建立的一般使用者：預設要求首次登入變更；管理員本人不強制"""
    manager = _cli_manager(tmp_path, monkeypatch)
    manager.create_user("boss", "boss-pass", "admin")
    answers = iter(["", "someone", answer])  # 是否建立使用者→帳號→是否強制
    monkeypatch.setattr("builtins.input", lambda *_: next(answers))
    monkeypatch.setattr(container_script, "prompt_new_password", lambda _min: "new-pass-1")

    container_script.offer_first_user(manager, 1)
    assert _flag(manager, "someone") is expected
    assert _flag(manager, "boss") is False
