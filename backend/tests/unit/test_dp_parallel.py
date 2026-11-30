"""差分隱私數值加噪的多核心平行化（展示站 100 萬筆逾時的修正）。

機制與保證不變，這裡驗證：平行與單行程的輸出形狀、缺值位置、型別一致；雜訊分佈符合理論；
取消運算能停下行程；行程池開不起來時退回單行程；環境變數能關閉平行。
"""
import threading
import time

import numpy as np
import pandas as pd
import pytest

from app.core.cancellation import run_with_cancel_event
from app.core.errors import PetsError
from app.engines.dp.mechanisms import NumericNoiser
from app.engines.dp.mechanisms import parallel as parallel_module


def _series(n: int = 4000) -> pd.Series:
    values = np.arange(n, dtype=float)
    values[::97] = np.nan  # 一些缺值
    return pd.Series(values, index=pd.RangeIndex(100, 100 + n), name="薪資")


def _forced_parallel() -> NumericNoiser:
    # min_parallel_seconds=0：不論資料多小都走多行程
    return NumericNoiser(workers=2, min_parallel_seconds=0.0)


def test_parallel_keeps_shape_index_nan_positions_and_integer_values():
    s = _series()
    out = _forced_parallel().apply(s, epsilon=1.0, delta=0.0, sensitivity=1)
    assert out.dtype == "float64"
    assert out.name == "薪資"
    assert out.index.equals(s.index)
    assert out.isna().equals(s.isna())
    assert (out.dropna() % 1 == 0).all()  # 離散機制：輸出仍是整數值


def test_parallel_matches_serial_output_contract():
    s = _series()
    serial = NumericNoiser(workers=1).apply(s, 1.0, 0.0, 1)
    para = _forced_parallel().apply(s, 1.0, 0.0, 1)
    assert serial.shape == para.shape and serial.isna().equals(para.isna())
    assert serial.dtype == para.dtype


def test_parallel_noise_distribution_matches_theory_laplace():
    """離散 Laplace（ε=1、敏感度 1）：雜訊平均 0、變異數 2α/(1-α)²，α=e^-ε。"""
    n = 20000
    s = pd.Series(np.zeros(n))
    noise = _forced_parallel().apply(s, 1.0, 0.0, 1).to_numpy()
    alpha = np.exp(-1.0)
    theoretical_var = 2 * alpha / (1 - alpha) ** 2
    assert abs(noise.mean()) < 0.1
    assert abs(noise.var() / theoretical_var - 1) < 0.1


def test_parallel_noise_distribution_gaussian_discrete():
    """δ>0 走離散高斯（也是實際最慢的那條）：平均 0、標準差為正且各塊之間沒有重複序列。"""
    n = 6000
    s = pd.Series(np.zeros(n))
    noise = _forced_parallel().apply(s, 5.0, 1e-5, 3).to_numpy()
    assert abs(noise.mean()) < 0.5
    assert noise.std() > 0.5
    half = n // 2
    # 各行程的亂數彼此獨立（不是同一個種子重複產生）：前後兩半不會逐項相同
    assert not np.array_equal(noise[:half], noise[half:])


def test_small_work_stays_in_a_single_process(monkeypatch):
    def boom(*args, **kwargs):
        raise AssertionError("小資料不該啟動行程池")
    monkeypatch.setattr(parallel_module, "ProcessPoolExecutor", boom)
    out = NumericNoiser(workers=4).apply(_series(500), 1.0, 0.0, 1)  # 預估遠小於門檻
    assert len(out) == 500


def test_env_var_disables_parallel(monkeypatch):
    monkeypatch.setenv(parallel_module.WORKERS_ENV, "1")
    assert parallel_module.resolve_workers() == 1
    monkeypatch.setenv(parallel_module.WORKERS_ENV, "3")
    assert parallel_module.resolve_workers() == 3
    monkeypatch.setenv(parallel_module.WORKERS_ENV, "不是數字")
    assert 1 <= parallel_module.resolve_workers() <= parallel_module.MAX_DEFAULT_WORKERS


def test_falls_back_to_single_process_when_pool_cannot_start(monkeypatch):
    def cannot_start(*args, **kwargs):
        raise PermissionError("沒有權限建立行程")
    monkeypatch.setattr(parallel_module, "ProcessPoolExecutor", cannot_start)
    s = _series(800)
    out = _forced_parallel().apply(s, 1.0, 0.0, 1)
    assert out.isna().equals(s.isna()) and len(out) == len(s)


def test_cancel_stops_parallel_noising_quickly():
    """取消旗標一設起，等待迴圈就停掉全部行程並拋 ERR_CANCELLED（不必等整批算完）。"""
    event = threading.Event()
    event.set()
    s = pd.Series(np.zeros(300000))  # 單行程要算好幾秒；有取消就該很快停
    started = time.time()
    with pytest.raises(PetsError) as info:
        run_with_cancel_event(event, _forced_parallel().apply, s, 5.0, 1e-5, 3)
    assert info.value.error_code == "ERR_CANCELLED"
    assert time.time() - started < 20
