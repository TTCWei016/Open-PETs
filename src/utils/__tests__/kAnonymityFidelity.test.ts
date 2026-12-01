import { describe, it, expect } from 'vitest';
import { computeKAnonymityFidelity, formatFidelityScore, formatFidelityPercent, FIDELITY_PASS_THRESHOLD } from '../kAnonymityFidelity';

const toCsv = (header: string[], rows: Array<Array<string | number>>): string => [header.join(','), ...rows.map((row) => row.join(','))].join('\n');

describe('computeKAnonymityFidelity（欄位分布相似度；2026-11-30 起不再計算欄位間相關性）', () => {
    const header = ['年齡', '疾病', '職業'];
    const original = toCsv(header, [[31, '感冒', 'A'], [35, '感冒', 'A'], [42, '糖尿病', 'B'], [48, '糖尿病', 'B']]);

    it('處理前後完全相同 → 相似度 1，達標', () => {
        const result = computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: original, evaluatedColumns: header, anchorColumns: ['疾病', '職業'] })!;
        expect(result.columnShapes).toBeCloseTo(1);
        expect(result.isPassed).toBe(true);
        expect(result.belowThresholdItems).toHaveLength(0);
        expect(result.excludedColumns).toEqual([]);
    });

    it('泛化值平均攤回涵蓋的原始值：30-39 攤回 31、35，分布不變', () => {
        const processed = toCsv(header, [['30-39', '感冒', 'A'], ['30-39', '感冒', 'A'], ['40-49', '糖尿病', 'B'], ['40-49', '糖尿病', 'B']]);
        const result = computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: processed, evaluatedColumns: header, anchorColumns: ['疾病', '職業'] })!;
        expect(result.columnShapes).toBeCloseTo(1);
        expect(result.isPassed).toBe(true);
    });

    it('全部遮成「*」→ 該欄分布相似度大幅下降，列在未達 75% 的欄位裡；欄位間關聯不再評估', () => {
        // 年齡分布偏斜（31 歲佔大多數）：全部遮成「*」後被攤成均勻分布，與原始分布差很多
        const skewedRows: Array<[number, string, string]> = [[31, '感冒', 'A'], [31, '感冒', 'A'], [31, '感冒', 'A'], [31, '感冒', 'A'], [31, '感冒', 'A'], [48, '糖尿病', 'B'], [42, '糖尿病', 'B']];
        const skewed = toCsv(header, skewedRows);
        const processed = toCsv(header, skewedRows.map(([, disease, job]) => ['*', disease, job]));
        const result = computeKAnonymityFidelity({ originalCsvText: skewed, processedCsvText: processed, evaluatedColumns: header, anchorColumns: ['疾病', '職業'] })!;
        expect(result.belowThresholdItems.map((item) => item.label)).toEqual(['年齡']);
        expect(result.belowThresholdItems.every((item) => item.score < FIDELITY_PASS_THRESHOLD)).toBe(true);
        expect(result.belowThresholdItems.every((item) => !item.label.includes(' × '))).toBe(true);
        expect(Object.keys(result)).not.toContain('columnPairTrends');
        expect(Object.keys(result)).not.toContain('overall');
    });

    it('有列被刪除時以未處理欄位配對；刪除造成分布偏移會扣分', () => {
        const processed = toCsv(header, [['30-39', '感冒', 'A'], ['30-39', '感冒', 'A']]);
        const result = computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: processed, evaluatedColumns: header, anchorColumns: ['疾病', '職業'] })!;
        expect(result.columnShapes).toBeLessThan(FIDELITY_PASS_THRESHOLD);
        expect(result.isPassed).toBe(false);
    });

    it('配對失敗回傳 null', () => {
        const processed = toCsv(header, [['30-39', '不存在', 'Z']]);
        expect(computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: processed, evaluatedColumns: header, anchorColumns: ['疾病', '職業'] })).toBeNull();
    });

    it('未處理欄位都是常數時，依泛化設定配對，不會在刪除列之後整串錯位', () => {
        const stationHeader = ['車站', '業者'];
        const stationOriginal = toCsv(stationHeader, [['大安', 'T'], ['淡水', 'T'], ['大安', 'T'], ['板橋', 'T'], ['板橋', 'T']]);
        // 淡水那一筆被刪除；其餘泛化到「市」
        const stationProcessed = toCsv(stationHeader, [['臺北市', 'T'], ['臺北市', 'T'], ['新北市', 'T'], ['新北市', 'T']]);
        const config = {
            columns: { 車站: { role: 'quasi_identifier' }, 業者: { role: 'non_sensitive' } },
            generalization_matrices: { 車站: { mapping: { 大安: ['大安', '臺北市'], 淡水: ['淡水', '新北市'], 板橋: ['板橋', '新北市'] } } },
        };
        const result = computeKAnonymityFidelity({ originalCsvText: stationOriginal, processedCsvText: stationProcessed, evaluatedColumns: ['車站'], anchorColumns: ['業者'], kAnonymityConfig: config })!;
        // 正確配對：臺北市只涵蓋大安、新北市只涵蓋板橋 → 攤回後與原始分布只差被刪除的淡水（1 − 0.2 = 0.8）
        expect(result.columnShapes).toBeCloseTo(0.8, 5);
    });

    it('日期全在同一年時改以「日」分組，泛化到月會依天數平均攤回而扣分', () => {
        const dateHeader = ['時間', '業者'];
        // 1 月 1 日 100 筆、1 月 2～11 日各 1 筆（共 110 個不同時間，觸發分組）
        const rows: Array<[string, string]> = [];
        for (let index = 0; index < 100; index += 1) rows.push([`2024-01-01 08:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}`, 'T']);
        for (let day = 2; day <= 11; day += 1) rows.push([`2024-01-${String(day).padStart(2, '0')} 08:00:00`, 'T']);
        const dateOriginal = toCsv(dateHeader, rows);
        const sameResult = computeKAnonymityFidelity({ originalCsvText: dateOriginal, processedCsvText: dateOriginal, evaluatedColumns: ['時間'], anchorColumns: ['業者'] })!;
        expect(sameResult.columnShapes).toBeCloseTo(1, 5);
        const monthResult = computeKAnonymityFidelity({ originalCsvText: dateOriginal, processedCsvText: toCsv(dateHeader, rows.map(() => ['2024-01', 'T'])), evaluatedColumns: ['時間'], anchorColumns: ['業者'] })!;
        // 攤回後 11 天各 1/11；原始 1 月 1 日佔 100/110 → 相似度 1 − (100/110 − 1/11) ≈ 0.18
        expect(monthResult.columnShapes).toBeCloseTo(1 - (100 / 110 - 1 / 11), 5);
    });

    it('未處理欄位被寫成小數（1 → 1.0）、日期格式不同時仍能配對，不會整個算不出來', () => {
        const mixedHeader = ['生日', '公車站數'];
        const mixedOriginal = toCsv(mixedHeader, [['1950/1/5', 1], ['1951/3/2', 2], ['1950/7/9', 1], ['1960/2/2', 3]]);
        // 1951 那筆被刪除；生日泛化到年；公車站數輸出成小數
        const mixedProcessed = toCsv(mixedHeader, [['1950', '1.0'], ['1950', '1.0'], ['1960', '3.0']]);
        const config = {
            columns: { 生日: { role: 'quasi_identifier' }, 公車站數: { role: 'non_sensitive' } },
            generalization_hierarchies: { 生日: { levels: ['day', 'month', 'year'] } },
        };
        const result = computeKAnonymityFidelity({ originalCsvText: mixedOriginal, processedCsvText: mixedProcessed, evaluatedColumns: ['生日', '公車站數'], anchorColumns: ['公車站數'], kAnonymityConfig: config });
        expect(result).not.toBeNull();
    });

    it('顯示捨去到小數二位，未達標不會顯示成 0.75', () => {
        expect(formatFidelityScore(0.7499)).toBe('0.74');
        expect(formatFidelityScore(0.9734)).toBe('0.97');
        expect(formatFidelityPercent(0.9634)).toBe('96%');
        expect(formatFidelityPercent(0.7499)).toBe('74%');
    });
});

// ── 專家回饋 P-11（2026-11-30 最終處置）：相似度僅計保留欄位，已移除的欄位不納入並列出 ─────────────
describe('已移除的欄位不納入相似度（專家回饋 P-11）', () => {
    const header = ['年齡', '疾病', '職業'];
    const original = toCsv(header, [[31, '感冒', 'A'], [35, '感冒', 'A'], [42, '糖尿病', 'B'], [48, '糖尿病', 'B'], [50, '糖尿病', 'B'], [29, '感冒', 'A']]);
    const withoutOccupation = toCsv(['年齡', '疾病'], [[31, '感冒'], [35, '感冒'], [42, '糖尿病'], [48, '糖尿病'], [50, '糖尿病'], [29, '感冒']]);
    const input = { evaluatedColumns: header, anchorColumns: ['疾病'] };

    it('輸出少了一欄：該欄不評估，改列在 excludedColumns', () => {
        const result = computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: withoutOccupation, ...input })!;
        expect(result.evaluatedColumns).not.toContain('職業');
        expect(result.excludedColumns).toEqual(['職業']);
    });

    it('移除欄位不會拉低相似度：與保留欄位本身完整保留時相同', () => {
        const kept = computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: original, ...input })!;
        const removed = computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: withoutOccupation, ...input })!;
        expect(removed.columnShapes).toBeCloseTo(kept.columnShapes, 6);
        expect(removed.isPassed).toBe(true);
    });

    it('只有保留欄位被泛化失真時才扣分，與是否有欄位被移除無關', () => {
        const skewedRows: Array<[number, string, string]> = [[31, '感冒', 'A'], [31, '感冒', 'A'], [31, '感冒', 'A'], [31, '感冒', 'A'], [31, '感冒', 'A'], [48, '糖尿病', 'B'], [42, '糖尿病', 'B']];
        const skewed = toCsv(header, skewedRows);
        const masked = toCsv(['年齡', '疾病'], skewedRows.map(([, disease]) => ['*', disease]));
        const result = computeKAnonymityFidelity({ originalCsvText: skewed, processedCsvText: masked, ...input })!;
        expect(result.excludedColumns).toEqual(['職業']);
        expect(result.belowThresholdItems.map((item) => item.label)).toEqual(['年齡']);
    });

    it('原始資料本來就沒有的欄位仍略過，也不算「已移除」', () => {
        const result = computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: original, evaluatedColumns: [...header, '不存在的欄位'], anchorColumns: ['疾病'] })!;
        expect(result.evaluatedColumns).not.toContain('不存在的欄位');
        expect(result.excludedColumns).not.toContain('不存在的欄位');
    });

    it('所有候選欄位都被移除時沒有可計算的欄位 → null（畫面顯示「無法計算」）', () => {
        const onlyDisease = toCsv(['疾病'], [['感冒'], ['感冒'], ['糖尿病'], ['糖尿病'], ['糖尿病'], ['感冒']]);
        expect(computeKAnonymityFidelity({ originalCsvText: original, processedCsvText: onlyDisease, evaluatedColumns: ['年齡', '職業'], anchorColumns: ['疾病'] })).toBeNull();
    });
});
