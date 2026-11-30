"""數值加噪的多核心平行化（★ 2026-11-27：展示站 100 萬筆差分隱私逾時）。

問題：離散型機制（diffprivlib 的 Geometric／GaussianDiscrete）一次只能加噪一個值，且每次都向作業系統要
安全亂數。100 萬列的離散高斯（δ>0）每個值約 74 微秒、合計約 74 秒；風險評估還要再重做幾次，單一請求
很容易超過展示站通道約 100 秒的上限。

做法：把「要加噪的值」切成幾塊，丟給多個行程各自加噪再依序接回來。
- 機制、參數、保證完全不變：每個行程自己建立同樣的機制，各自向作業系統取安全亂數
  （diffprivlib 預設用 SystemRandom，不是可預測的偽隨機，也沒有共用種子），各值的雜訊彼此獨立。
- 只有「預估要算很久」才平行（預估秒數 ≥ PARALLEL_MIN_SECONDS）：行程啟動約 1～3 秒，小資料不划算。
- 取消運算：等待期間輪詢 check_cancelled()，被取消就停掉全部行程。
- 行程池開不起來（權限、資源限制）時退回單一行程，不影響結果。
- 環境變數 OPEN_PETS_DP_WORKERS=1 可關閉平行（或指定行程數）。
"""
import logging
import multiprocessing
import os
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from concurrent.futures.process import BrokenProcessPool

import numpy as np
from diffprivlib.mechanisms import GaussianDiscrete, Geometric

from app.core.cancellation import check_cancelled

logger = logging.getLogger(__name__)

WORKERS_ENV = "OPEN_PETS_DP_WORKERS"
MAX_DEFAULT_WORKERS = 8
# 單次加噪的粗估耗時（秒），只用來決定值不值得平行（實測：離散高斯約 74µs、離散 Laplace 約 5µs）
GAUSSIAN_SECONDS_PER_VALUE = 75e-6
LAPLACE_SECONDS_PER_VALUE = 5e-6
# 預估單欄要算超過這個秒數才啟動多行程（行程啟動與資料傳遞約 1～3 秒）
PARALLEL_MIN_SECONDS = 6.0
# 取消運算的輪詢間隔（秒）
CANCEL_POLL_SECONDS = 0.5


def build_mechanism(epsilon: float, delta: float, sensitivity: int):
    """δ>0 → 離散高斯、δ=0 → 離散 Laplace（與 NumericNoiser 原本的分派一致）。"""
    if delta > 0:
        return GaussianDiscrete(epsilon=epsilon, delta=delta, sensitivity=sensitivity)
    return Geometric(epsilon=epsilon, sensitivity=sensitivity)


def noise_chunk(args: tuple) -> list[float]:
    """對一塊值加噪（在工作行程裡執行；單一行程時也走同一條路，行為完全相同）。"""
    epsilon, delta, sensitivity, values = args
    mech = build_mechanism(epsilon, delta, sensitivity)
    return [float(mech.randomise(int(x))) for x in values]


def resolve_workers() -> int:
    """要用幾個行程：環境變數優先（1＝不平行），否則取可用核心數、最多 8。"""
    raw = os.environ.get(WORKERS_ENV)
    if raw:
        try:
            return max(1, int(raw))
        except ValueError:
            logger.warning("%s=%r 不是整數，改用預設值", WORKERS_ENV, raw)
    try:
        available = len(os.sched_getaffinity(0))  # 尊重容器／工作集的 CPU 限制（Linux）
    except AttributeError:
        available = os.cpu_count() or 1
    return max(1, min(available, MAX_DEFAULT_WORKERS))


def estimated_seconds(n_values: int, delta: float) -> float:
    """依機制粗估單行程要算幾秒。"""
    return n_values * (GAUSSIAN_SECONDS_PER_VALUE if delta > 0 else LAPLACE_SECONDS_PER_VALUE)


def _stop_pool(pool: ProcessPoolExecutor, futures: list) -> None:
    """取消運算：撤掉尚未開始的工作並結束所有工作行程。"""
    for future in futures:
        future.cancel()
    # 先記下工作行程（shutdown 之後池子會清空自己的清單），再撤掉待辦、結束行程
    processes = list((getattr(pool, "_processes", None) or {}).values())
    pool.shutdown(wait=False, cancel_futures=True)
    for process in processes:
        try:
            process.terminate()
        except Exception:  # noqa: BLE001 — 行程可能已自行結束
            pass


def noise_values(
    values: np.ndarray,
    epsilon: float,
    delta: float,
    sensitivity: int,
    workers: int,
    min_parallel_seconds: float = PARALLEL_MIN_SECONDS,
) -> list[float]:
    """對（已排除缺值的）值逐一加噪，回傳與輸入同順序的結果。"""
    n = len(values)
    serial_args = (epsilon, delta, sensitivity, values)
    if workers <= 1 or n < 2 or estimated_seconds(n, delta) < min_parallel_seconds:
        return noise_chunk(serial_args)

    # 切成比行程數多的塊，讓先做完的行程接著做下一塊（各塊耗時不會完全相同）
    chunks = np.array_split(values, min(workers * 2, n))
    try:
        pool = ProcessPoolExecutor(max_workers=workers, mp_context=multiprocessing.get_context("spawn"))
    except (OSError, NotImplementedError, PermissionError, ValueError) as error:
        logger.warning("差分隱私平行加噪無法啟動行程池，改用單一行程：%s", error)
        return noise_chunk(serial_args)

    futures: list = []
    try:
        try:
            futures = [pool.submit(noise_chunk, (epsilon, delta, sensitivity, chunk)) for chunk in chunks]
            pending = set(futures)
            while pending:
                _, pending = wait(pending, timeout=CANCEL_POLL_SECONDS, return_when=FIRST_COMPLETED)
                check_cancelled()
            results = [future.result() for future in futures]
        except BaseException:
            _stop_pool(pool, futures)  # 取消或任何錯誤：都不留下仍在跑的行程
            raise
    except (BrokenProcessPool, OSError, PermissionError) as error:
        # 工作行程被系統結束（例如記憶體不足）或無法建立：退回單一行程，結果不受影響、只是比較慢
        logger.warning("差分隱私平行加噪中斷，改用單一行程重做：%s", error)
        return noise_chunk(serial_args)
    finally:
        pool.shutdown(wait=True, cancel_futures=True)
    return [value for chunk_result in results for value in chunk_result]
