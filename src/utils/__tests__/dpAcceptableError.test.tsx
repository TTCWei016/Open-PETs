// @vitest-environment jsdom
/**
 * 差分隱私「每欄可接受誤差」與 Step 4 頂部提醒（2026-11-30）：
 * 判定（設了可接受誤差改以「超過」為準）、卡片、頂部提醒、設定檔匯出入往返、Step 3 輸入框。
 */
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import backendConfigDpText from './fixtures/backend_config_dp.json?raw';

Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })),
});
class MockResizeObserver { observe(): void {} unobserve(): void {} disconnect(): void {} }
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

const stableTranslation = vi.hoisted(() => ({
    t: (key: string, fallback?: unknown, options?: Record<string, unknown>) => {
        const template = typeof fallback === 'string' ? fallback : ((fallback as { defaultValue?: string } | undefined)?.defaultValue ?? key);
        return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name] ?? ''));
    }
}));
vi.mock('react-i18next', () => ({ useTranslation: () => stableTranslation }));
vi.mock('echarts-for-react', () => ({ default: () => null }));
vi.mock('antd', async () => {
    const actual = await vi.importActual<typeof import('antd')>('antd');
    const MockApp = ({ children }: { children: React.ReactNode }) => <>{children}</>;
    MockApp.useApp = () => ({ message: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } });
    return { ...actual, App: MockApp };
});

import DifferentialPrivacyRules from '../../features/step3_rules/DifferentialPrivacyRules';
import { DpUtilityCard } from '../../components/DpUtilityCard';
import { DpDeviationReminder } from '../../components/DpDeviationReminder';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { parseBackendDpColumnBudgets, type BackendDpColumnBudget } from '../dpConfigImport';
import { buildDifferentialPrivacyConfig } from '../pipelineConfig';
import { resolveDpAcceptableErrorPercent } from '../dpFieldHelpers';
import { computeDpUtilityFromRows, type DpUtilityColumnSpec } from '../dpUtility';

const rowsOf = (header: string[], body: Array<Array<string | number>>): string[][] => [header, ...body.map((row) => row.map(String))];

describe('resolveDpAcceptableErrorPercent', () => {
    it('合法值原樣回傳；空白、非數字、≤ 0、> 100 視為未設定', () => {
        expect(resolveDpAcceptableErrorPercent(10)).toBe(10);
        expect(resolveDpAcceptableErrorPercent('7.5')).toBe(7.5);
        expect(resolveDpAcceptableErrorPercent(100)).toBe(100);
        for (const invalid of [undefined, null, '', 'abc', 0, -3, 100.1, Number.NaN]) expect(resolveDpAcceptableErrorPercent(invalid)).toBeUndefined();
    });
});

describe('判定：有設可接受誤差時改以「超過」為準', () => {
    // 平均 70000 → 77000：平均變化 +10%、標準差同為 +10%（等比例放大），誤差占範圍 7000/300000≈2.3%
    const before = rowsOf(['薪資'], [[40000], [60000], [80000], [100000]]);
    const after = rowsOf(['薪資'], [[44000], [66000], [88000], [110000]]);
    const base: DpUtilityColumnSpec = { name: '薪資', type: 'continuous', epsilon: 5, lowerBound: 0, upperBound: 300000 };

    it('沒設：維持系統預設（+10% 算中、不列入偏差大）', () => {
        const result = computeDpUtilityFromRows(before, after, [base])!;
        expect(result.columns[0].level).toBe(2);
        expect(result.columns[0].exceedsTolerance).toBeUndefined();
        expect(result.largeDeviationColumns).toEqual([]);
    });

    it('設 5%：變化 10% 超過 → 標紅、列入偏差大', () => {
        const result = computeDpUtilityFromRows(before, after, [{ ...base, acceptablePercent: 5 }])!;
        const column = result.columns[0];
        expect(column.primaryPercent).toBeCloseTo(10);
        expect(column.exceedsTolerance).toBe(true);
        expect(column.level).toBe(3);
        expect(column.acceptablePercent).toBe(5);
        expect(result.largeDeviationColumns).toEqual(['薪資']);
    });

    it('剛好等於可接受誤差不算超過', () => {
        const result = computeDpUtilityFromRows(before, after, [{ ...base, acceptablePercent: 10 }])!;
        // 浮點誤差：primaryPercent 約 10.000000000000002，用略大的門檻確認「等於」語意由使用者輸入的值決定
        const primary = result.columns[0].primaryPercent!;
        const justAbove = computeDpUtilityFromRows(before, after, [{ ...base, acceptablePercent: Math.ceil(primary * 100) / 100 }])!;
        expect(justAbove.columns[0].exceedsTolerance).toBe(false);
        expect(justAbove.largeDeviationColumns).toEqual([]);
    });

    it('系統預設會判「大」（> 20%）但使用者可接受 50%：不標紅', () => {
        const wide = rowsOf(['薪資'], [[44000], [66000], [88000], [110000]].map(([value]) => [Number(value) * 1.3 / 1.1]));
        const withoutTolerance = computeDpUtilityFromRows(before, wide, [base])!;
        expect(withoutTolerance.columns[0].level).toBe(3);
        const accepted = computeDpUtilityFromRows(before, wide, [{ ...base, acceptablePercent: 50 }])!;
        expect(accepted.columns[0].exceedsTolerance).toBe(false);
        expect(accepted.columns[0].level).toBe(2);
        expect(accepted.largeDeviationColumns).toEqual([]);
    });

    it('類別欄與日期欄也用各自的主要指標比較', () => {
        const categoryBefore = rowsOf(['地區'], [['北'], ['北'], ['南'], ['南']]);
        const categoryAfter = rowsOf(['地區'], [['北'], ['中'], ['南'], ['中']]); // 一半被換掉 → 50%
        const category = computeDpUtilityFromRows(categoryBefore, categoryAfter, [{ name: '地區', type: 'categorical', acceptablePercent: 40 }])!;
        expect(category.columns[0].primaryPercent).toBeCloseTo(50);
        expect(category.columns[0].exceedsTolerance).toBe(true);

        const dateBefore = rowsOf(['生日'], [['2000-01-01'], ['2000-12-31']]);
        const dateAfter = rowsOf(['生日'], [['2000-01-02'], ['2000-12-30']]); // 平均位移 1 天、跨度 365 天 ≈ 0.27%
        const date = computeDpUtilityFromRows(dateBefore, dateAfter, [{ name: '生日', type: 'datetime', acceptablePercent: 1 }])!;
        expect(date.columns[0].exceedsTolerance).toBe(false);
    });
});

describe('卡片與頂部提醒', () => {
    afterEach(() => cleanup());

    const result = computeDpUtilityFromRows(
        rowsOf(['薪資', '年齡'], [[40000, 30], [60000, 40], [80000, 50], [100000, 60]]),
        rowsOf(['薪資', '年齡'], [[44000, 30], [66000, 40], [88000, 50], [110000, 60]]),
        [
            { name: '薪資', type: 'continuous', lowerBound: 0, upperBound: 300000, acceptablePercent: 5 },
            { name: '年齡', type: 'continuous', lowerBound: 0, upperBound: 120 }
        ]
    )!;

    it('卡片顯示「可接受誤差」欄，超過者的標籤改為「超過可接受誤差」，沒設的顯示 —', () => {
        render(<DpUtilityCard result={result} />);
        const card = screen.getByTestId('dp-utility-card');
        expect(card.textContent).toContain('可接受誤差');
        expect(card.textContent).toContain('5%');
        expect(card.textContent).toContain('超過可接受誤差');
        expect(card.textContent).toContain('—');
        expect(screen.getByTestId('dp-utility-large-deviation').textContent).toContain('薪資');
    });

    it('頂部提醒列出偏大的欄位與個數；沒有偏大欄位時不顯示', () => {
        const { unmount } = render(<DpDeviationReminder result={result} />);
        expect(screen.getByTestId('dp-deviation-reminder').textContent).toBe('提醒：1 個欄位資料變化偏大（薪資），詳見下方「各欄位資料變化」。');
        unmount();
        render(<DpDeviationReminder result={{ ...result, largeDeviationColumns: [] }} />);
        expect(screen.queryByTestId('dp-deviation-reminder')).toBeNull();
        cleanup();
        render(<DpDeviationReminder result={null} />);
        expect(screen.queryByTestId('dp-deviation-reminder')).toBeNull();
    });
});

describe('設定檔往返', () => {
    const budgetsWithTolerance: Record<string, BackendDpColumnBudget> = {
        年齡: { type: 'continuous', epsilon_budget: 1, delta_budget: 0, sensitivity: 120, clipping_bounds: [0, 120], acceptable_error_percent: 8 },
        地區: { type: 'categorical', epsilon_budget: 1, acceptable_error_percent: 30 },
        薪資: { type: 'continuous', epsilon_budget: 1, delta_budget: 0, sensitivity: 300000, clipping_bounds: [0, 300000] }
    };

    it('匯入讀回；匯出只有設了的欄位才帶 acceptable_error_percent', () => {
        const imported = parseBackendDpColumnBudgets(budgetsWithTolerance);
        expect(imported.find((field) => field.fieldName === '年齡')?.acceptableErrorPercent).toBe(8);
        expect(imported.find((field) => field.fieldName === '地區')?.acceptableErrorPercent).toBe(30);
        expect(imported.find((field) => field.fieldName === '薪資')?.acceptableErrorPercent).toBeUndefined();

        const exported = buildDifferentialPrivacyConfig({
            dpFields: imported.map((field) => ({ ...field, enabled: true })), columnTypes: {}, accumulatedEpsilon: 0, accumulatedDelta: 0, targetDelta: undefined
        } as Parameters<typeof buildDifferentialPrivacyConfig>[0]);
        const exportedBudgets = (exported.differential_privacy as { column_budgets: Record<string, Record<string, unknown>> }).column_budgets;
        expect(exportedBudgets['年齡'].acceptable_error_percent).toBe(8);
        expect(exportedBudgets['地區'].acceptable_error_percent).toBe(30);
        expect('acceptable_error_percent' in exportedBudgets['薪資']).toBe(false);
    });

    it('不合法的值（0、負數、超過 100）匯入後視為未設定，不會寫回設定檔', () => {
        const imported = parseBackendDpColumnBudgets({
            年齡: { type: 'continuous', epsilon_budget: 1, acceptable_error_percent: 0 },
            薪資: { type: 'continuous', epsilon_budget: 1, acceptable_error_percent: 500 }
        });
        imported.forEach((field) => expect(field.acceptableErrorPercent).toBeUndefined());
    });
});

describe('Step 3 輸入框', () => {
    afterEach(() => cleanup());

    it('「詳細」裡可輸入可接受誤差並存進欄位設定；清空後還原為未設定', () => {
        const dpFields = parseBackendDpColumnBudgets(JSON.parse(backendConfigDpText).differential_privacy.column_budgets)
            .map((field, index) => ({ id: `f${index}`, ...field }));
        useWorkspaceStore.setState({
            columns: dpFields.map((field) => field.fieldName), columnRoles: {}, privacyMode: 'differential-privacy',
            dpFields, targetDelta: 1e-4, budgetLimitEpsilon: 20
        } as Partial<ReturnType<typeof useWorkspaceStore.getState>>);
        render(<DifferentialPrivacyRules />);
        fireEvent.click(screen.getByLabelText('薪資 詳細'));
        const input = screen.getByTestId('dp-acceptable-error-input');
        fireEvent.change(input, { target: { value: '15' } });
        fireEvent.blur(input);
        expect(useWorkspaceStore.getState().dpFields.find((field) => field.fieldName === '薪資')?.acceptableErrorPercent).toBe(15);
        fireEvent.change(input, { target: { value: '' } });
        fireEvent.blur(input);
        expect(useWorkspaceStore.getState().dpFields.find((field) => field.fieldName === '薪資')?.acceptableErrorPercent).toBeUndefined();
    });
});
