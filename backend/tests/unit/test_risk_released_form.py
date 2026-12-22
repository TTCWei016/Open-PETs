"""三攻擊的比對基準：原始資料須先換算成釋出後的寫法再比對。

泛化後的值（"30-39"）與原始值（34）直接比對永遠對不上，攻擊必定失敗、風險恆為 0——
那個 0 是「沒比對成功」，不是「安全」。本檔固定兩件事：
  - 泛化有名無實（一值一標籤）時，風險須與未泛化時相同，不可變成 0
  - 真的達到 K-匿名時，指認性仍為 0，不因換算而誤報
"""
import numpy as np
import pandas as pd
import pytest

from app.core.config import ColumnConfig, ColumnInfo, DPColumnConfig
from app.core.errors import PetsError
from app.engines.risk import AttackAssessor, DeidBridge, run_attacks
from app.engines.risk.released_form import to_released_form

QI = ["年齡", "郵遞區號"]


@pytest.fixture
def people():
    rng = np.random.default_rng(3)
    n = 600
    age = rng.integers(20, 80, n)
    zipcode = rng.integers(100, 120, n)
    group = (age // 10 + zipcode) % 3
    disease = np.where(rng.random(n) < 0.8, group, rng.integers(0, 3, n))
    return pd.DataFrame(
        {
            "年齡": age,
            "郵遞區號": zipcode.astype(str),
            "疾病": [f"D{d}" for d in disease],
        }
    )


def _config(bin_width=None, **zip_settings):
    bins = bin_width and [
        {"min": lo, "max": lo + bin_width, "label": f"{lo} 起"} for lo in range(20, 80, bin_width)
    ]
    return ColumnConfig(
        columns={
            "年齡": ColumnInfo(role="quasi_identifier", type="numeric"),
            "郵遞區號": ColumnInfo(role="quasi_identifier", type="string", **zip_settings),
            "疾病": ColumnInfo(role="sensitive", type="categorical"),
        },
        generalization_hierarchies={"年齡": {"bins": bins}} if bins else {},
    )


def _run(df, cfg, k=1, **params):
    return run_attacks(
        df, QI, ["疾病"], "k-anon", cfg,
        {"k": k, "suppression_limit_percent": 100, "limit_exceeded_action": "allow_with_warning", **params},
        n_iter=300,
    )


def test_relabelling_without_protection_does_not_lower_the_risk(people):
    """每個年齡各自一個標籤＝只換寫法、沒有保護，指認性風險須與原值相同"""
    raw = _run(people, _config())
    relabelled = _run(people, _config(bin_width=1))
    assert raw.singling_out_risk > 0.1
    assert relabelled.singling_out_risk == raw.singling_out_risk


def test_inference_uses_generalized_features_on_both_sides(people):
    """推斷性：模型以泛化值訓練，評分的特徵也須是泛化值，否則準確率連瞎猜都不如"""

    class _Spy:
        def run(self, syn, ori, ctrl, qi_cols, sensitive_col, rng=None):
            for col in qi_cols:
                assert set(ori[col]) | set(ctrl[col]) == set(syn[col]) | set(ctrl[col])
                assert ori[col].tolist() == syn[col].tolist()  # k=1 無抑制，逐列相同
            return 0.9, 0.5, 0.3

    report = AttackAssessor(
        QI, ["疾病"], "k-anon", _config(bin_width=10), {"k": 1}, inference=_Spy()
    ).run(people)
    assert report.inference_risk == pytest.approx(0.8, abs=1e-4)


def test_real_k_anonymity_still_scores_zero_singling_out(people):
    """真的達到 K-匿名：任何查詢都命中 0 或至少 k 人，換算後不得誤報"""
    report = _run(people, _config(bin_width=20), k=5)
    assert report.singling_out_risk == 0.0


# ---------- 換算本身 ----------


def test_released_form_keeps_rows_and_does_not_touch_the_input(people):
    before = people.copy()
    out = to_released_form("k-anon", people, _config(bin_width=10), {"k": 5}, [*QI, "疾病"])
    pd.testing.assert_frame_equal(people, before)
    assert out.index.equals(people.index)
    assert set(out["年齡"]) == {f"{lo} 起" for lo in range(20, 80, 10)}
    assert out["疾病"].tolist() == people["疾病"].tolist()


def test_released_form_matches_the_published_rows(people):
    """與實際釋出的資料逐列相同（k=1，不抑制）：遮蔽與未加鹽雜湊都算在內"""
    for settings in ({"strategy": "partial"}, {"strategy": "hash"}):
        cfg = _config(bin_width=10, **settings)
        syn = DeidBridge().produce_syn("k-anon", people, cfg, {"k": 1})
        out = to_released_form("k-anon", people, cfg, {"k": 1}, QI)
        pd.testing.assert_frame_equal(out[QI], syn[QI])


def test_salted_hash_is_left_as_is(people):
    """加鹽雜湊：攻擊者沒有鹽，無從把手上的值換成雜湊值，換算反而高估風險"""
    cfg = _config(bin_width=10, strategy="hash")
    out = to_released_form("k-anon", people, cfg, {"k": 1, "salt_key": "s3cret"}, QI)
    assert out["郵遞區號"].tolist() == people["郵遞區號"].tolist()
    assert out["年齡"].iloc[0].endswith("起")


def test_dp_and_undeclared_columns_are_unchanged(people):
    """差分隱私是隨機加噪，沒有可套用的換算規則；K-匿名設定未宣告的欄位兩邊本來就都是原值"""
    dp = to_released_form("dp", people, DPColumnConfig(column_budgets={}), {}, QI)
    pd.testing.assert_frame_equal(dp[QI], people[QI])
    extra = people.assign(血型="A")
    out = to_released_form("k-anon", extra, _config(bin_width=10), {"k": 1}, [*QI, "血型"])
    assert set(out["血型"]) == {"A"}


def test_column_removed_by_deid_still_reports_the_same_error(people):
    cfg = _config(strategy="remove")
    with pytest.raises(PetsError) as exc:
        _run(people, cfg)
    assert exc.value.error_code == "ERR_CONFIG_DATA_MISMATCH"
