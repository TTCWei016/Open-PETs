"""差分隱私「隱私稽核」測試（privacy auditing）。

目的：實際執行時的隱私損失是否與宣稱的 ε 一致？證明（理論）正確不代表實作正確；
稽核以經驗方式檢驗輸出：對兩份相鄰輸入（只差一筆紀錄，即 canary）各執行機制許多次，
找一個輸出事件 E，使 P[E | 輸入 1] 與 P[E | 輸入 0] 的比值最大，據此估出「實際 ε 的下界」。
下界若超過宣稱的 ε，即證明實作違反其宣稱（Tramèr 等，2022，Debugging differential privacy）。

本檔的設計：
  - 下界採 Clopper-Pearson 信賴區間（p1 取下限、p0 取上限）再取對數比，
    並對門檻數做 Bonferroni 校正；信賴水準 1 − 1e-6，故宣稱成立時誤報機率可忽略。
  - 每個「通過」測試都配一個「稽核有效」對照：刻意讓機制的宣稱與實際不符
    （相鄰輸入差距大於申報敏感度），稽核必須抓得到；否則稽核本身無效，通過不具意義。
  - 另設健全性下界：下界不得遠低於宣稱 ε，避免機制被過度加噪、稽核形同虛設卻通過。
  - 輸出事件限於一維門檻事件（輸出 ≥ t），屬單次檢定，能力有限，只能估下界，
    不能證明隱私；「下界 ≤ ε」是必要而非充分條件。

執行：uv run pytest -m privacy_audit
"""
import numpy as np
import pandas as pd
import pytest
from scipy.stats import beta

from app.core.config import DPColumnConfig
from app.engines.dp import run_dp
from app.engines.dp.mechanisms.categorical import KRandomizedResponse
from app.engines.dp.mechanisms.numeric import NumericNoiser

pytestmark = pytest.mark.privacy_audit

N_SAMPLES = 100_000
CONFIDENCE_ALPHA = 1e-6
N_THRESHOLDS = 19


def _cp_bounds(k: int, n: int, alpha: float) -> tuple[float, float]:
    """Clopper-Pearson 雙邊 (1 − alpha) 信賴區間。"""
    lower = 0.0 if k == 0 else float(beta.ppf(alpha / 2, k, n - k + 1))
    upper = 1.0 if k == n else float(beta.ppf(1 - alpha / 2, k + 1, n - k))
    return lower, upper


def epsilon_lower_bound(out0: np.ndarray, out1: np.ndarray) -> float:
    """由兩組輸出估實際 ε 的下界（雙向取最大；至少為 0）。

    事件取「輸出 ≥ t」與「輸出 < t」，t 取合併樣本的分位數。
    """
    out0 = np.asarray(out0, dtype=float)
    out1 = np.asarray(out1, dtype=float)
    pooled = np.concatenate([out0, out1])
    thresholds = np.unique(np.quantile(pooled, np.linspace(0.05, 0.95, N_THRESHOLDS)))
    # 兩個方向 × 兩個事件，Bonferroni：每個比例用 alpha / (檢定總數)
    n_tests = 4 * len(thresholds)
    alpha = CONFIDENCE_ALPHA / n_tests
    best = 0.0
    for t in thresholds:
        for hit0, hit1 in (
            (int((out0 >= t).sum()), int((out1 >= t).sum())),
            (int((out0 < t).sum()), int((out1 < t).sum())),
        ):
            lo0, hi0 = _cp_bounds(hit0, len(out0), alpha)
            lo1, hi1 = _cp_bounds(hit1, len(out1), alpha)
            for num_lo, den_hi in ((lo1, hi0), (lo0, hi1)):
                if num_lo > 0 and den_hi > 0:
                    best = max(best, float(np.log(num_lo / den_hi)))
    return best


def _noise_constant(value: int, epsilon: float, sensitivity: int) -> np.ndarray:
    series = pd.Series([float(value)] * N_SAMPLES)
    return NumericNoiser().apply(series, epsilon, 0.0, sensitivity).to_numpy()


# ──────────────────────────── 機制層：離散 Laplace ────────────────────────────


@pytest.mark.parametrize("epsilon", [0.5, 1.0])
def test_discrete_laplace_actual_epsilon_not_above_claim(epsilon):
    """相鄰輸入差一個敏感度：實際 ε 下界不得超過宣稱值，且不得遠低於（健全性）。"""
    sensitivity = 10
    out0 = _noise_constant(0, epsilon, sensitivity)
    out1 = _noise_constant(sensitivity, epsilon, sensitivity)
    lower = epsilon_lower_bound(out0, out1)
    assert lower <= epsilon, f"實際 ε 下界 {lower:.3f} 高於宣稱 {epsilon}"
    # 單次門檻稽核抓得到理論值的相當比例；過低代表機制被過度加噪或稽核失效
    assert lower >= 0.4 * epsilon, f"下界 {lower:.3f} 遠低於宣稱 {epsilon}，稽核不具鑑別力"


def test_audit_detects_underdeclared_sensitivity():
    """稽核有效性對照：相鄰輸入差 3 倍申報敏感度時，實際 ε 約為宣稱的 3 倍，必須被抓到。"""
    epsilon, sensitivity = 1.0, 10
    out0 = _noise_constant(0, epsilon, sensitivity)
    out1 = _noise_constant(3 * sensitivity, epsilon, sensitivity)
    assert epsilon_lower_bound(out0, out1) > epsilon


# ──────────────────────────── 機制層：k-RR ────────────────────────────


def test_krr_actual_epsilon_not_above_claim():
    epsilon = 1.0
    half = N_SAMPLES // 2
    series = pd.Series(["a"] * half + ["b"] * half)
    out = KRandomizedResponse().apply(series, epsilon)
    out_when_a = (out.iloc[:half] == "a").to_numpy().astype(float)
    out_when_b = (out.iloc[half:] == "a").to_numpy().astype(float)
    lower = epsilon_lower_bound(out_when_b, out_when_a)
    assert lower <= epsilon, f"實際 ε 下界 {lower:.3f} 高於宣稱 {epsilon}"
    assert lower >= 0.4 * epsilon


# ──────────────────────────── 管線層：含截斷與敏感度申報 ────────────────────────────


def _pipeline_outputs(
    low: float, high: float, epsilon: float, declared_sensitivity: float
) -> tuple[np.ndarray, np.ndarray]:
    """相鄰資料集的 canary：同一筆紀錄的值落在截斷下限 vs 上限，取其輸出分佈。

    逐格獨立加噪，故以大量相同 canary 值取樣即得該筆紀錄的輸出分佈。
    """
    config = DPColumnConfig(
        column_budgets={
            "年齡": {
                "type": "continuous",
                "epsilon_budget": epsilon,
                "sensitivity": declared_sensitivity,
                "clipping_bounds": [low, high],
                "out_of_bounds_strategy": "clamp",
            }
        }
    )
    outs = []
    for value in (low, high):
        df = pd.DataFrame({"年齡": [float(value)] * N_SAMPLES})
        df_out, _ = run_dp(df, config)
        outs.append(df_out["年齡"].to_numpy(dtype=float))
    return outs[0], outs[1]


def test_pipeline_age_sensitivity_equals_bounds_width():
    """敏感度申報為截斷寬度：實際 ε 下界不得超過宣稱值（專家測得年齡實際 ε 高於宣稱的情形）。"""
    epsilon = 1.0
    out0, out1 = _pipeline_outputs(low=0, high=100, epsilon=epsilon, declared_sensitivity=100)
    lower = epsilon_lower_bound(out0, out1)
    assert lower <= epsilon, f"實際 ε 下界 {lower:.3f} 高於宣稱 {epsilon}"
    assert lower >= 0.4 * epsilon


def test_pipeline_audit_detects_sensitivity_below_bounds_width():
    """稽核有效性對照：申報敏感度小於截斷寬度（寬度的 1/4），實際 ε 約為宣稱的 4 倍，必須被抓到。

    這正是「宣稱 ε 與實際不符」最常見的成因：使用者申報的敏感度未涵蓋資料實際可能的差距。
    """
    epsilon = 1.0
    out0, out1 = _pipeline_outputs(low=0, high=100, epsilon=epsilon, declared_sensitivity=25)
    assert epsilon_lower_bound(out0, out1) > epsilon


# ──────────────────────────── 管線層：日期欄 ────────────────────────────


def _datetime_outputs(
    values: tuple[str, str], epsilon: float, declared_sensitivity: float | None
) -> tuple[np.ndarray, np.ndarray]:
    """日期欄 canary：同一筆紀錄為兩個不同日期時的輸出分佈（以天計）。截斷範圍 100 天。"""
    budget = {
        "type": "datetime",
        "epsilon_budget": epsilon,
        "time_clipping_bounds": ["2000-01-01", "2000-04-10"],
        "time_out_of_bounds_strategy": "clamp",
    }
    if declared_sensitivity is not None:
        budget["sensitivity"] = declared_sensitivity
    config = DPColumnConfig(column_budgets={"生日": budget})
    outs = []
    for value in values:
        df_out, _ = run_dp(pd.DataFrame({"生日": [value] * N_SAMPLES}), config)
        days = pd.to_datetime(df_out["生日"]) - pd.Timestamp("2000-01-01")
        outs.append(days.dt.days.to_numpy(dtype=float))
    return outs[0], outs[1]


@pytest.mark.parametrize("declared_sensitivity", [100, None])
@pytest.mark.parametrize(
    "values",
    [("2000-01-01", "2000-04-10"), ("1900-01-01", "2100-01-01")],
    ids=["on_bounds", "outside_bounds"],
)
def test_pipeline_datetime_actual_epsilon_not_above_claim(values, declared_sensitivity):
    """日期落在界線上或遠在界線外：實際 ε 下界都不得超過宣稱值（加噪前未截斷時，界線外的情形會超過）。"""
    epsilon = 1.0
    out0, out1 = _datetime_outputs(values, epsilon, declared_sensitivity)
    lower = epsilon_lower_bound(out0, out1)
    assert lower <= epsilon, f"實際 ε 下界 {lower:.3f} 高於宣稱 {epsilon}"
    assert lower >= 0.4 * epsilon


def test_pipeline_datetime_audit_detects_sensitivity_below_bounds_width():
    """稽核有效性對照：申報敏感度為截斷寬度的 1/4，必須被抓到。"""
    epsilon = 1.0
    out0, out1 = _datetime_outputs(("2000-01-01", "2000-04-10"), epsilon, 25)
    assert epsilon_lower_bound(out0, out1) > epsilon
