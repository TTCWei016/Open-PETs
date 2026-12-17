// @vitest-environment jsdom
/**
 * ★ 專家回饋 P-07：後端回報的有效 ε（敏感度小於截斷寬度時才有）要能顯示在 Step 4 與報告快照。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { DpEffectiveEpsilonHint } from '../../components/DpEffectiveEpsilonHint';
import { buildComplianceReportSnapshot, extractDpEffectiveEpsilon, formatDpEffectiveEpsilon } from '../complianceReport';
import { RISK_ATTACK_DEFAULT_PARAMS } from '../riskAssessment';

const stableTranslation = vi.hoisted(() => ({
    t: (key: string, fallback?: unknown, options?: Record<string, unknown>) => {
        const template = typeof fallback === 'string' ? fallback : key;
        return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name] ?? ''));
    }
}));
vi.mock('react-i18next', () => ({ useTranslation: () => stableTranslation }));

const perColumn = [
    { column: '年齡', epsilon: 1, effective_epsilon: 4 },
    { column: '薪資', epsilon: 2, effective_epsilon: null },
    { column: '生日', epsilon: 1 },
];

describe('extractDpEffectiveEpsilon', () => {
    it('只取有效 ε 為數字的欄位（null、缺漏、非有限值都不列）', () => {
        expect(extractDpEffectiveEpsilon(perColumn)).toEqual([{ column: '年齡', epsilon: 1, effectiveEpsilon: 4 }]);
        expect(extractDpEffectiveEpsilon([{ column: 'x', epsilon: 1, effective_epsilon: Number.POSITIVE_INFINITY }])).toEqual([]);
        expect(extractDpEffectiveEpsilon(null)).toEqual([]);
        expect(extractDpEffectiveEpsilon(undefined)).toEqual([]);
    });
});

describe('Step 4 有效 ε 提醒', () => {
    afterEach(() => cleanup());

    it('有資料時列出「宣稱 ε → 有效 ε」', () => {
        render(<DpEffectiveEpsilonHint items={extractDpEffectiveEpsilon(perColumn)} />);
        const hint = screen.getByTestId('dp-effective-epsilon-hint');
        expect(hint.textContent).toContain('1 個欄位');
        expect(hint.textContent).toContain('年齡：ε 1 → 有效 ε 約 4');
        expect(hint.textContent).toContain('實際隱私損失高於設定的 ε');
    });

    it('有效 ε 取到小數 2 位並去掉多餘的 0，避免與宣稱 ε 看起來一樣', () => {
        expect(formatDpEffectiveEpsilon(4)).toBe('4');
        expect(formatDpEffectiveEpsilon(1.2)).toBe('1.2');
        expect(formatDpEffectiveEpsilon(1.0449)).toBe('1.04');
        render(<DpEffectiveEpsilonHint items={[{ column: '薪資', epsilon: 1, effectiveEpsilon: 1.25 }]} />);
        expect(screen.getByTestId('dp-effective-epsilon-hint').textContent).toContain('薪資：ε 1 → 有效 ε 約 1.25');
    });

    it('沒有資料時不顯示', () => {
        render(<DpEffectiveEpsilonHint items={[]} />);
        expect(screen.queryByTestId('dp-effective-epsilon-hint')).toBeNull();
        cleanup();
        render(<DpEffectiveEpsilonHint items={undefined} />);
        expect(screen.queryByTestId('dp-effective-epsilon-hint')).toBeNull();
    });
});

describe('報告快照帶有效 ε', () => {
    const baseInput = {
        kValue: 5, maxSuppressionPercent: 5, limitExceededAction: null, suppressionMethod: null, cellFillMethod: null,
        dpAccumulatedEpsilon: 1, dpAccumulatedDelta: 0, dpDefaultDelta: 0, riskAttackParams: RISK_ATTACK_DEFAULT_PARAMS,
        attackRisks: null, capReport: null, suppressionRatePercent: null, consumedEpsilon: 1,
        deidentifiedColumnsCount: 1, totalColumnsCount: 1,
    };

    it('差分隱私且有資料才寫入；沒有資料不寫（舊紀錄相容）', () => {
        const items = extractDpEffectiveEpsilon(perColumn);
        expect(buildComplianceReportSnapshot({ ...baseInput, privacyMode: 'differential-privacy', dpEffectiveEpsilon: items }).dpEffectiveEpsilon)
            .toEqual([{ column: '年齡', epsilon: 1, effectiveEpsilon: 4 }]);
        expect(buildComplianceReportSnapshot({ ...baseInput, privacyMode: 'differential-privacy', dpEffectiveEpsilon: [] })).not.toHaveProperty('dpEffectiveEpsilon');
        expect(buildComplianceReportSnapshot({ ...baseInput, privacyMode: 'differential-privacy' })).not.toHaveProperty('dpEffectiveEpsilon');
    });

    it('K-匿名不寫', () => {
        expect(buildComplianceReportSnapshot({ ...baseInput, privacyMode: 'k-anonymity', dpEffectiveEpsilon: extractDpEffectiveEpsilon(perColumn) })).not.toHaveProperty('dpEffectiveEpsilon');
    });
});
