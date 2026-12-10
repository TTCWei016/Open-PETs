"""保留欄位組合的唯一紀錄比例（補充指標，不列入通過判定）。

問題：處理後資料中，有多少比例的紀錄，其「全部保留欄位的值組合」在整份資料裡只出現一次？

三攻擊與 K-匿名的 k 值只檢視使用者標記的欄位，而準識別欄位很難事先標記完整
（單看都不像識別碼的欄位，組合起來仍可能唯一識別個人；Narayanan & Shmatikov, 2008）。
本指標不依賴使用者標記，直接對所有保留欄位計算，作為補充參考。

計算方式與 anonymization/metrics.py 相同：整數編碼分組後以 bincount 計組大小，
百萬筆級資料不逐列比對字串。缺失值視為一種值（dropna=False），與抑制後的「*」一致。
"""

from __future__ import annotations

import numpy as np
import pandas as pd


def unique_record_ratio(df: pd.DataFrame, columns: list[str] | None = None) -> float | None:
    """回傳「值組合只出現一次的紀錄數 ÷ 總紀錄數」（0.0～1.0）。

    資料為空或沒有任何欄位可比對時回傳 None（無從計算，不以 0 冒充）。
    """
    cols = list(df.columns) if columns is None else [c for c in columns if c in df.columns]
    n_rows = len(df)
    if n_rows == 0 or not cols:
        return None
    group_ids = df[cols].groupby(cols, sort=False, dropna=False).ngroup().to_numpy()
    sizes = np.bincount(group_ids)
    return float((sizes == 1).sum() / n_rows)
