/**
 * ============================================================================
 * 檔案名稱 (File): dataUsageNotes.ts
 * 模組功能 (Description): Step4 下載處理後資料時附上的「資料使用注意事項」（給資料使用方）。
 * ============================================================================
 * ★ 2026-10-08 諮詢會（郭博鈞執行長）：一般使用單位取得處理後資料，可能用了不適用的統計操作而作出錯誤解讀，
 *   例如經差分隱私處理後統計「年齡最大的 10%」，已非實際的那 10%；複雜統計方法更可能產生偏差。
 *   下載時先顯示注意事項，並可一併下載成文字檔，隨資料交給使用方。
 */

export type DataUsageNotesMode = 'k-anonymity' | 'differential-privacy';

export interface DataUsageNotesContext
{
    mode: DataUsageNotesMode;
    /** 原始檔名（選填，寫入文字檔表頭） */
    sourceFileName?: string | null;
    /** K-匿名：K 值 */
    kValue?: number | null;
    /** 差分隱私：實際消耗 ε */
    consumedEpsilon?: number | string | null;
    /** ★ 專家回饋 P-01：未經去識別化處理、原樣輸出的欄位（檢測結論不涵蓋它們，請使用者自行確認是否為非隱私資料） */
    rawOutputColumns?: string[];
    /**
     * 差分隱私：輸出中未加噪的欄位（含原樣輸出與雜湊）。非空時整份輸出不具差分隱私保證，
     * 處理方式不再單獨顯示 ε，並於注意事項補一條警語（2026-12-09 專家回函）。
     */
    unnoisedColumns?: readonly string[];
    /**
     * ★ 專家回饋 P-09：本次資料未達標（K-匿名抑制率超過上限）但使用者選了「仍產出」而放行下載。
     *   有值時，文字檔第一段先寫明未達標，避免檔案離開系統後被當成達標資料。
     */
    unmetSuppression?: { ratePercent: number; limitPercent: number } | null;
    /** 產出時間（預設為現在） */
    generatedAt?: Date;
}

/** 未達標放行時的警語（文字檔第一段與下載確認視窗共用同一句） */
export const describeUnmetSuppressionWarning = (unmet: { ratePercent: number; limitPercent: number }): string =>
    `本資料未達標：抑制率 ${Number(unmet.ratePercent.toFixed(3))}% 超過設定上限 ${Number(unmet.limitPercent.toFixed(3))}%，部分紀錄被刪除或遮蔽的比例偏高，資料可用性可能不佳；k-匿名等隱私檢查與風險評估仍通過。`;

/** 兩種模式共通的注意事項 */
export const COMMON_DATA_USAGE_NOTES: readonly string[] = [
    '本資料中已設定去識別化處理的欄位，部分已被泛化、遮蔽、雜湊或加入雜訊，與原始資料不同；檢測結論只適用這些欄位。',
    '請勿嘗試以其他資料比對、還原或推測特定個人。',
    '本資料適合用於群體層級的統計分析，不宜用於針對個人的判斷或決策。',
];

/** K-匿名專屬注意事項 */
export const K_ANONYMITY_DATA_USAGE_NOTES: readonly string[] = [
    '年齡、地區、日期等欄位可能已改為區間或較粗的類別（例如「30-39」），計算平均數、中位數時只能以區間估算，結果為近似值；也請勿把區間再推估回單一數值。',
    '不足 K 筆之群組的紀錄可能已被刪除或遮蔽（顯示為 *），統計總數可能少於原始資料；人數較少之群體（例如少數族群、偏遠地區）受影響最大，比例可能失真。',
];

/** 差分隱私專屬注意事項 */
export const DIFFERENTIAL_PRIVACY_DATA_USAGE_NOTES: readonly string[] = [
    '數值已加入隨機雜訊，單一筆資料的數值不是真實值；只有彙總大量資料（例如平均數、總數）時，雜訊才會互相抵銷，結果才較可靠。',
    '最大值、最小值、排名、百分位數（例如「年齡最大的 10%」）受雜訊影響最大，算出來的已不是實際的那一群人，請勿據此作成決策。',
    '分組後筆數很少的群組，統計誤差相對很大，建議合併分組後再解讀。',
    '超出設定上下限的原始數值，可能已被拉回到上下限，極端值會被低估。',
    '迴歸、相關係數等較複雜的統計方法可能產生偏差，使用前建議先與資料提供單位確認。',
];

/**
 * 差分隱私輸出含未加噪欄位時的警語。差分隱私保證的是整份輸出而非個別欄位（Dwork, 2006），
 * 只要有一個欄位未加噪，整份輸出即不具差分隱私保證（Dwork & Roth, 2014, Theorem 3.16）。
 */
export const buildUnnoisedColumnsNote = (unnoisedColumns: readonly string[]): string =>
    `本次輸出含未加噪欄位（${unnoisedColumns.map((columnName) => `「${columnName}」`).join('、')}），整體不具差分隱私保證；` +
    '這些欄位維持原值或僅經確定性轉換（例如雜湊），可與其他資料比對，請勿將本資料視為已受差分隱私保護。';

/**
 * 依模式取得完整注意事項清單（共通在前、模式專屬在後）。
 * 差分隱私且有未加噪欄位時，把警語放在模式專屬注意事項之首。
 */
export const getDataUsageNotes = (mode: DataUsageNotesMode, rawOutputColumns: readonly string[] = [], unnoisedColumns: readonly string[] = []): string[] => [
    ...COMMON_DATA_USAGE_NOTES,
    // ★ 專家回饋 P-01：有原樣輸出的欄位時明列出來，並說明檢測結論不涵蓋它們
    ...(rawOutputColumns.length > 0
        ? [`以下欄位未經去識別化處理、原樣輸出：${rawOutputColumns.join('、')}。這些欄位不在檢測結論的範圍內，請自行確認它們不含個人隱私資料後再使用或提供。`]
        : []),
    ...(mode === 'differential-privacy' && unnoisedColumns.length > 0 ? [buildUnnoisedColumnsNote(unnoisedColumns)] : []),
    ...(mode === 'k-anonymity' ? K_ANONYMITY_DATA_USAGE_NOTES : DIFFERENTIAL_PRIVACY_DATA_USAGE_NOTES),
];

const pad2 = (numberValue: number): string => String(numberValue).padStart(2, '0');
const formatLocalDateTime = (dateValue: Date): string =>
    `${dateValue.getFullYear()}-${pad2(dateValue.getMonth() + 1)}-${pad2(dateValue.getDate())} ${pad2(dateValue.getHours())}:${pad2(dateValue.getMinutes())}`;

/** 處理方式一行摘要（例如「K-匿名（K = 5）」「差分隱私（消耗 ε = 1.5）」） */
export const describeProcessingMethod = (context: DataUsageNotesContext): string =>
{
    if (context.mode === 'k-anonymity')
    {
        return Number.isFinite(Number(context.kValue)) && context.kValue !== null && context.kValue !== undefined
            ? `K-匿名（K = ${context.kValue}，每群至少 ${context.kValue} 筆資料無法區分）`
            : 'K-匿名';
    }
    // 含未加噪欄位時不再單獨顯示 ε，以免機關誤以為整份資料已受差分隱私保護
    if ((context.unnoisedColumns ?? []).length > 0) return '差分隱私（含未加噪欄位，整體不具差分隱私保證）';
    const epsilonNumber = Number(context.consumedEpsilon);
    return context.consumedEpsilon !== null && context.consumedEpsilon !== undefined && Number.isFinite(epsilonNumber)
        ? `差分隱私（消耗隱私預算 ε = ${Number(epsilonNumber.toFixed(6))}）`
        : '差分隱私';
};

/** 組出隨資料附上的純文字說明（Windows 記事本可直接開啟，換行用 CRLF） */
export const buildDataUsageNotesText = (context: DataUsageNotesContext): string =>
{
    const lines: string[] = [
        ...(context.unmetSuppression ? ['【未達標】' + describeUnmetSuppressionWarning(context.unmetSuppression), ''] : []),
        '資料使用注意事項',
        '====================',
        ...(context.sourceFileName ? [`原始資料：${context.sourceFileName}`] : []),
        `處理方式：${describeProcessingMethod(context)}`,
        `產出時間：${formatLocalDateTime(context.generatedAt ?? new Date())}`,
        '',
        ...getDataUsageNotes(context.mode, context.rawOutputColumns, context.unnoisedColumns ?? []).map((noteText, noteIndex) => `${noteIndex + 1}. ${noteText}`),
        '',
        '如有疑問，請洽資料提供單位。',
    ];
    return lines.join('\r\n') + '\r\n';
};
