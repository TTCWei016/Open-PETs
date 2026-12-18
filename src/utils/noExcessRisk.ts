/**
 * 「主要攻擊未優於控制組或亂猜基準」提示（S_ori ≤ max(S_ctrl, S_base)）。
 *
 * 風險公式 max(0, (S_ori − max(S_ctrl, S_base)) / (1 − max(S_ctrl, S_base)))：
 * 當主要攻擊成功率 S_ori 不高於 max(S_ctrl, S_base)（控制攻擊與基準攻擊中較強者）時，
 * 分子不為正，風險以 0 計。此時 0 的意思是攻擊沒有贏過「不需該筆資料也能達到」的成功率
 * （控制組，或只看欄位分布的亂猜），兩者差距屬抽樣隨機性，並非另有風險被掩蓋。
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
        return translate('step4.risk.no_excess_all', '主要攻擊未優於控制組或亂猜基準，風險已以 0 計');
    }
    return translate('step4.risk.no_excess_partial', '{{below}}／{{rounds}} 輪主要攻擊未優於控制組或亂猜基準，該輪風險以 0 計')
        .replace('{{below}}', String(info.below))
        .replace('{{rounds}}', String(info.rounds));
};
