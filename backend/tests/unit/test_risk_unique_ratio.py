"""保留欄位組合唯一紀錄比例（補充指標）單元測試。

涵蓋：
  - unique_record_ratio：全唯一／全重複／混合、缺失值與「*」視為一種值、空資料與無欄位回 None
  - 指定欄位子集（只看部分欄位）
  - AttackAssessor：報告帶出比例與欄位清單，且不影響三攻擊分數與同 seed 重現
  - 降級報告不帶此指標
"""
import numpy as np
import pandas as pd

from app.engines.risk import AttackAssessor
from app.engines.risk.uniqueness import unique_record_ratio


def test_all_unique():
    df = pd.DataFrame({"a": [1, 2, 3, 4], "b": ["x", "y", "z", "w"]})
    assert unique_record_ratio(df) == 1.0


def test_all_duplicated():
    df = pd.DataFrame({"a": [1, 1, 1, 1], "b": ["x", "x", "x", "x"]})
    assert unique_record_ratio(df) == 0.0


def test_mixed_counts_records_not_groups():
    # 兩筆相同（不唯一）＋兩筆各自唯一 → 2/4
    df = pd.DataFrame({"a": [1, 1, 2, 3], "b": ["x", "x", "y", "z"]})
    assert unique_record_ratio(df) == 0.5


def test_combination_unique_even_if_each_column_repeats():
    """單看每欄都有重複，組合起來卻每筆唯一（專家指出的情形）。"""
    df = pd.DataFrame({"a": [1, 1, 2, 2], "b": ["x", "y", "x", "y"]})
    assert unique_record_ratio(df, ["a"]) == 0.0
    assert unique_record_ratio(df, ["b"]) == 0.0
    assert unique_record_ratio(df) == 1.0


def test_missing_and_star_are_values():
    df = pd.DataFrame({"a": [np.nan, np.nan, "*", "*", "k"], "b": [1, 1, 2, 2, 3]})
    # NaN 組與「*」組各兩筆（不唯一），僅 "k" 唯一
    assert unique_record_ratio(df) == 0.2


def test_empty_or_no_columns_returns_none():
    assert unique_record_ratio(pd.DataFrame({"a": []})) is None
    assert unique_record_ratio(pd.DataFrame({"a": [1, 2]}), ["不存在"]) is None


class _CoarseBridge:
    def produce_syn(self, method, df, config, params=None):
        out = df.copy()
        out["年齡"] = (out["年齡"] // 10) * 10
        return out


class _DropIdBridge:
    """移除一欄，驗證計算範圍取自實際保留的欄位。"""

    def produce_syn(self, method, df, config, params=None):
        out = df.copy()
        if "職業" in out.columns:
            out = out.drop(columns=["職業"])
        return out


def _assessor(bridge, **kw):
    return AttackAssessor(
        ["年齡", "地區"], ["疾病"], method="k-anon", deid_config=None, bridge=bridge, n_iter=20, **kw
    )


def test_report_has_ratio_and_columns(sample_df):
    report = _assessor(_CoarseBridge()).run(sample_df)
    assert report.unique_record_ratio is not None
    assert 0.0 <= report.unique_record_ratio <= 1.0
    assert set(report.unique_record_columns) == set(sample_df.columns)
    assert "補充指標" in report.message
    assert "不列入通過判定" in report.message


def test_columns_follow_retained_columns(sample_df):
    report = _assessor(_DropIdBridge()).run(sample_df)
    assert "職業" in sample_df.columns
    assert "職業" not in report.unique_record_columns


def test_does_not_change_attack_scores(sample_df):
    """補充指標不消耗攻擊用亂數，同 seed 三攻擊分數一致。"""
    a = _assessor(_CoarseBridge(), seed=7).run(sample_df)
    b = _assessor(_CoarseBridge(), seed=7).run(sample_df)
    assert a.singling_out_risk == b.singling_out_risk
    assert a.linkability_risk == b.linkability_risk
    assert a.unique_record_ratio == b.unique_record_ratio


def test_multi_round_average(sample_df):
    report = _assessor(_CoarseBridge(), n_repeats=3, overlap_ratio=0.0).run(sample_df)
    assert report.n_repeats == 3
    assert report.unique_record_ratio is not None


def test_degraded_report_has_no_ratio(sample_df):
    report = AttackAssessor(
        [], ["疾病"], method="k-anon", deid_config=None, bridge=_CoarseBridge()
    ).run(sample_df)
    assert report.singling_out_risk == -1.0
    assert report.unique_record_ratio is None
    assert report.unique_record_columns is None


# ── 計算範圍由設定決定，與讀檔時有無省略欄位無關 ──────────────────────────────


def test_scope_k_anonymity_excludes_identifier_columns(sample_df, sample_config):
    """K-匿名：identifier（雜湊後必然各筆不同）不納入，否則比例恆為 100%。"""
    assessor = AttackAssessor(
        ["年齡", "地區"], ["疾病"], method="k-anon", deid_config=sample_config, bridge=_CoarseBridge()
    )
    cols = assessor._unique_ratio_columns(sample_df)
    assert "姓名" not in cols and "身分證號" not in cols
    assert {"年齡", "地區", "疾病", "薪資"} <= set(cols)


def test_scope_dp_is_risk_roles_plus_budget_columns(sample_df):
    from app.core.config import DPColumnConfig

    dp_cfg = DPColumnConfig(
        column_budgets={"年齡": {"type": "continuous", "epsilon_budget": 1.0, "sensitivity": 30.0}}
    )
    assessor = AttackAssessor(
        ["地區"], ["疾病"], method="dp", deid_config=dp_cfg, bridge=_CoarseBridge()
    )
    assert set(assessor._unique_ratio_columns(sample_df)) == {"年齡", "地區", "疾病"}
