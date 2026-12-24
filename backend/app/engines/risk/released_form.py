"""把原始資料換算成「釋出後的寫法」，供三攻擊比對。

三攻擊拿 syn（去識別後）與 ori／ctrl（原始值）比對。K-匿名會改寫值（34 → "30-39"），直接比對
永遠對不上，攻擊必定失敗、風險恆近 0——那個 0 是「沒比對成功」，不是「安全」。真實的攻擊者知道
（或猜得到）泛化規則，會先把手上的值換成同樣的寫法再比對，本模組即模擬這一步。

作法是對原始資料套用同一份 K-匿名設定、但不抑制（k=1）。泛化與遮蔽逐值進行、層級由設定檔固定，
不受資料內容影響，故換算結果與 syn 的寫法一致；抑制則是釋出資料少了哪些列／格，
不屬於寫法，不可套用到原始資料。

不換算的情形：
  - 差分隱私：隨機加噪，沒有固定的換算規則。
  - 加鹽雜湊：攻擊者沒有鹽，換算不出雜湊值；代為換算反而高估風險。未加鹽者任何人都算得出來，照樣換算。
"""
from typing import Any

import pandas as pd

from app.core.config import ColumnConfig
from app.engines.anonymization import run_k_anonymity

from .deid_bridge import is_k_anonymity


def _is_hashed(info: Any) -> bool:
    # 識別欄位的雜湊只認明確指定的 strategy（見 K-匿名流程 Step 2）
    strategy = info.strategy if info.role == "identifier" else info.get_effective_strategy()
    return strategy == "hash"


def to_released_form(
    method: str,
    df: pd.DataFrame,
    config: Any,
    params: dict[str, Any] | None,
    columns: list[str],
) -> pd.DataFrame:
    """回傳 df 的 columns 欄位（換算後），列數與索引不變；不改動傳入的 df。

    設定未宣告的欄位兩邊都是原值，原樣保留；被去識別移除的欄位不會出現在結果中。
    """
    cols = [c for c in dict.fromkeys(columns) if c in df.columns]
    if not is_k_anonymity(method) or not isinstance(config, ColumnConfig):
        return df[cols]

    salt_key = (params or {}).get("salt_key")
    salted = bool((salt_key or "").strip())
    declared = {
        c: config.columns[c]
        for c in cols
        if c in config.columns and not (salted and _is_hashed(config.columns[c]))
    }
    if not declared:
        return df[cols]

    # 設定只留要換算的欄位，省去處理攻擊用不到的欄位
    def only_declared(settings: dict | None) -> dict:
        return {c: v for c, v in (settings or {}).items() if c in declared}

    scoped = config.model_copy(
        update={
            "columns": declared,
            "generalization_hierarchies": only_declared(config.generalization_hierarchies),
            "generalization_matrices": only_declared(config.generalization_matrices),
            "qi_generalization_levels": only_declared(config.qi_generalization_levels),
        }
    )
    released, _ = run_k_anonymity(df[cols], scoped, k=1, salt_key=salt_key)
    return released
