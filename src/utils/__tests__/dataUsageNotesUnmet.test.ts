import { describe, it, expect } from 'vitest';
import { buildDataUsageNotesText, describeUnmetSuppressionWarning } from '../dataUsageNotes';

// ★ 專家回饋 P-09：未達標放行時，注意事項文字檔第一段先寫明未達標
describe('注意事項文字檔：未達標標示', () => {
    const generatedAt = new Date(2026, 11, 9, 10, 0);

    it('有 unmetSuppression：第一行就是【未達標】警語，並寫出抑制率與上限', () => {
        const text = buildDataUsageNotesText({ mode: 'k-anonymity', kValue: 5, generatedAt, unmetSuppression: { ratePercent: 31.25, limitPercent: 20 } });
        const lines = text.split('\r\n');
        expect(lines[0]).toBe('【未達標】' + describeUnmetSuppressionWarning({ ratePercent: 31.25, limitPercent: 20 }));
        expect(lines[0]).toContain('抑制率 31.25% 超過設定上限 20%');
        expect(lines[2]).toBe('資料使用注意事項');
    });

    it('沒有 unmetSuppression（達標或不適用）：與原本相同，不出現未達標字樣', () => {
        const text = buildDataUsageNotesText({ mode: 'k-anonymity', kValue: 5, generatedAt });
        expect(text.split('\r\n')[0]).toBe('資料使用注意事項');
        expect(text).not.toContain('未達標');
        expect(buildDataUsageNotesText({ mode: 'k-anonymity', kValue: 5, generatedAt, unmetSuppression: null })).toBe(text);
    });
});
