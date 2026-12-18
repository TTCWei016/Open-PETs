/**
 * 「主要攻擊未優於控制組」提示（S_ori ≤ S_ctrl）。
 *
 * 風險公式（後端 formula.risk_score）：主式 max(0, (S_ori − max(S_ctrl, S_base)) / (1 − max(S_ctrl, S_base)))；
 * 主式算出 0 但 S_ori 高於 S_ctrl 時改用 (S_ori − S_ctrl)/(1 − S_ctrl)。因此風險為 0 只剩一種情形：
 * 主要攻擊成功率 S_ori 不高於控制攻擊 S_ctrl——攻擊在原始資料上的表現不比在未參與處理的資料上好，
 * 兩者差距屬抽樣隨機性，並非另有風險被掩蓋。
 * 後端（AttackReport.*_no_excess_rounds）回報各攻擊有幾輪發生此情形，
 * 前端據以在 Step 4 與合規報告提示，讓讀者知道該項 0 的由來。
 *
 * 舊版後端不回傳這些欄位，視為未發生（不顯示提示）。
 */
import type { AttackReport } from '../api/apiService';

export type AttackKind = 'singling' | 'linkability' | 'inference';

/** below＝主要攻擊未優於比較基礎、風險以 0 計的輪數；rounds＝該攻擊的總輪數（n_repeats） */
export interface NoExcessInfo { below: number; rounds: number }
export type NoExcessMap = Record<AttackKind, NoExcessInfo>;

type TranslateFn = (key: string, defaultText: string) => string;

/** 從後端報告取出三攻擊的「主要攻擊未優於比較基礎」輪數；沒有報告時回 null */
export const extractNoExcess = (report: AttackReport | null | undefined): NoExcessMap | null => {
    if (!report) return null;
    const rounds = Math.max(1, report.n_repeats ?? 1);
    return {
        singling: { below: report.singling_out_no_excess_rounds ?? 0, rounds },
        linkability: { below: report.linkability_no_excess_rounds ?? 0, rounds },
        inference: { below: report.inference_no_excess_rounds ?? 0, rounds },
    };
};

/** 沒發生（或舊後端沒回傳）時回 null；全部輪次發生＝該項風險為 0，部分輪次則註明輪數 */
export const describeNoExcess = (info: NoExcessInfo | null | undefined, translate: TranslateFn): string | null => {
    if (!info || info.below <= 0) return null;
    if (info.below >= info.rounds) {
        return translate('step4.risk.no_excess_all', '主要攻擊未優於控制組，風險已以 0 計');
    }
    return translate('step4.risk.no_excess_partial', '{{below}}／{{rounds}} 輪主要攻擊未優於控制組，該輪風險以 0 計')
        .replace('{{below}}', String(info.below))
        .replace('{{rounds}}', String(info.rounds));
};
