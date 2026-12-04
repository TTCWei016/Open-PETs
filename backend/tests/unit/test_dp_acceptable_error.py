"""DP 欄位設定新增的選填欄位 acceptable_error_percent（結果頁「可接受誤差」）。

只供前端顯示與報告：引擎不使用、不影響加噪與預算；舊設定檔（沒有此鍵）行為不變。
"""
import pytest
from pydantic import ValidationError

from app.core.config import DPColumnConfig, parse_bundled_config_from_bytes
from app.engines.dp import run_dp


def _config(**extra):
    return DPColumnConfig(
        column_budgets={"年齡": {"type": "continuous", "epsilon_budget": 1.0, "sensitivity": 10, **extra}}
    )


@pytest.mark.parametrize("value", [0.1, 5, 20.0, 100])
def test_acceptable_error_percent_accepts_valid_values(value):
    config = _config(acceptable_error_percent=value)
    assert config.column_budgets["年齡"].acceptable_error_percent == value


@pytest.mark.parametrize("value", [0, -1, 100.5, 1000, float("nan")])
def test_acceptable_error_percent_rejects_out_of_range(value):
    with pytest.raises(ValidationError):
        _config(acceptable_error_percent=value)


def test_acceptable_error_percent_is_optional_and_defaults_to_none():
    assert _config().column_budgets["年齡"].acceptable_error_percent is None


@pytest.mark.parametrize("column_type, extra", [("categorical", {}), ("datetime", {})])
def test_acceptable_error_percent_allowed_for_every_column_type(column_type, extra):
    config = DPColumnConfig(
        column_budgets={"欄": {"type": column_type, "epsilon_budget": 1.0, "acceptable_error_percent": 15, **extra}}
    )
    config.validate_config()  # 不是離散化專用參數，任何型別都不該被擋


def test_acceptable_error_percent_does_not_change_the_dp_output_or_budget():
    import pandas as pd

    df = pd.DataFrame({"年齡": list(range(20, 60)) * 5})
    out_a, report_a = run_dp(df, _config(), default_delta=1e-5)
    out_b, report_b = run_dp(df, _config(acceptable_error_percent=5), default_delta=1e-5)
    assert len(out_a) == len(out_b)
    assert report_a.accumulated_epsilon == report_b.accumulated_epsilon


def test_bundle_with_acceptable_error_percent_parses():
    raw = (
        '{"version":"1.0","differential_privacy":{"enabled":true,"column_budgets":{"年齡":{"type":"continuous",'
        '"epsilon_budget":1.0,"sensitivity":10,"acceptable_error_percent":8}}}}'
    ).encode("utf-8")
    cfgs = parse_bundled_config_from_bytes(raw, "dp.json", "dp")
    assert cfgs.dp.column_budgets["年齡"].acceptable_error_percent == 8


def test_unknown_column_budget_key_is_still_rejected():
    with pytest.raises(ValidationError):
        _config(acceptable_error_pct=8)
