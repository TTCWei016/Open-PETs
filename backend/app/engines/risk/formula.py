"""再識別風險量化公式（單一真相來源，三攻擊共用）。"""


def risk_score(s_ori: float, s_ctrl: float, s_base: float) -> float:
    """規格的風險量化公式（單一真相來源，三攻擊共用）。

    最終風險 = max(0, (S_ori − max(S_ctrl, S_base)) / (1 − max(S_ctrl, S_base)))
    ＝主要攻擊「超出」控制組與瞎猜的那一截，標準化到 0~1。

    與原文（Giomi et al., 2023, "A Unified Framework for Quantifying Privacy Risk in
    Synthetic Data"）的差異與理由：
    - 原文以 (S_ori − S_ctrl) / (1 − S_ctrl) 計算，僅以控制組成功率為比較基礎。
      本套件改取 max(S_ctrl, S_base) 為比較基礎：控制組成功率反映「從母體統計規律就能達到的
      推測」，基準攻擊（S_base，以資料分布瞎猜）反映「完全不使用個體資訊的推測」。
      兩者任一偏高，都表示攻擊者的成功不是來自「對特定個人的資料外洩」，取較大者可避免
      在控制組樣本不足或偶然偏低時高估風險。
    - 當 S_base ≤ S_ctrl 時，結果與原文公式完全相同；只有在 S_base > S_ctrl 時，
      風險值才低於原文公式。
    - 分子以 0 為下限：S_ori 低於比較基礎時，差值來自抽樣隨機性而非資訊外洩，不呈現負風險。
    - 分母以 (1 − 比較基礎) 標準化，使完全成功（S_ori = 1）時風險為 1；加上 1e-9 僅避免
      比較基礎趨近 1 時除以零（此時分子亦趨近 0，結果為 0）。
    此為工程上的調整，非原文提出之公式，亦未經同儕審查；解讀風險值時應一併參考三項成功率。
    """
    baseline = max(s_ctrl, s_base)
    return max(0.0, (s_ori - baseline) / (1.0 - baseline + 1e-9))


def has_no_excess(s_ori: float, s_ctrl: float, s_base: float) -> bool:
    """主要攻擊是否未優於比較基礎（控制攻擊與基準攻擊中較強者）。

    ＝ risk_score 的分子 ≤ 0、風險以 0 計的情形：S_ori 低於或等於 max(S_ctrl, S_base)。
    與 risk_score 共用同一個比較基礎，供報告如實揭露「風險為 0 是因為攻擊沒贏過比較基礎」。
    """
    return s_ori <= max(s_ctrl, s_base)
