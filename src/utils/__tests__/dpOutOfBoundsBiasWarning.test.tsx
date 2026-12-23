// @vitest-environment jsdom
/**
 * 專家回饋 P-06：邊界溢出處理採用環繞或鏡像時，Step3 須提醒統計結果可能產生偏差；截斷（含未設定）不提醒。
 */
import React from 'react';
import { render, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import backendConfigDpText from './fixtures/backend_config_dp.json?raw';

Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })),
});
class MockResizeObserver { observe(): void {} unobserve(): void {} disconnect(): void {} }
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

const stableTranslation = vi.hoisted(() => ({
    t: (key: string, fallback?: unknown, values?: Record<string, unknown>) => (typeof fallback === 'string' ? fallback : key)
        .replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))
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
import { useWorkspaceStore, type DPField } from '../../store/useWorkspaceStore';
import { parseBackendDpColumnBudgets } from '../dpConfigImport';

const WARNING_TEST_ID = 'dp-out-of-bounds-bias-warning';

const renderWithFields = (changeField: (field: DPField) => DPField = (field) => field): DPField[] => {
    const dpFields = parseBackendDpColumnBudgets(JSON.parse(backendConfigDpText).differential_privacy.column_budgets)
        .map((field, index) => changeField({ id: `f${index}`, ...field } as DPField));
    useWorkspaceStore.setState({
        columns: dpFields.map((field) => field.fieldName), columnRoles: {}, privacyMode: 'differential-privacy',
        dpFields, targetDelta: 1e-4, budgetLimitEpsilon: 20
    } as Partial<ReturnType<typeof useWorkspaceStore.getState>>);
    render(<DifferentialPrivacyRules />);
    return dpFields;
};

describe('邊界溢出處理：環繞、鏡像之偏差提醒（專家回饋 P-06）', () => {
    afterEach(() => cleanup());

    it('匯入設定檔帶入環繞或鏡像時，不必展開「詳細」即於該欄顯示提醒；截斷與類別欄不顯示', () => {
        const dpFields = renderWithFields();
        const biasedFields = dpFields.filter((field) => field.outOfBoundsStrategy === 'wrap' || field.outOfBoundsStrategy === 'reflect');
        expect(biasedFields.map((field) => field.outOfBoundsStrategy).sort()).toEqual(['reflect', 'wrap']);
        expect(screen.queryAllByTestId('dp-field-advanced')).toHaveLength(0);

        dpFields.filter((field) => field.enabled).forEach((field) => {
            const warning = within(screen.getByTestId(`dp-field-row-${field.fieldName}`)).queryByTestId(WARNING_TEST_ID);
            if (!biasedFields.includes(field)) { expect(warning).toBeNull(); return; }
            expect(warning?.textContent).toContain(field.outOfBoundsStrategy === 'wrap' ? '環繞 (Wrap)' : '鏡像 (Reflect)');
            expect(warning?.textContent).toContain('建議改用「截斷」');
        });
    });

    it('日期欄採用鏡像時同樣提醒；未設定溢出處理（預設截斷）時不提醒', () => {
        renderWithFields((field) => ({ ...field, outOfBoundsStrategy: field.isDateTime ? 'reflect' : undefined }));
        expect(screen.getAllByTestId(WARNING_TEST_ID)).toHaveLength(1);
    });

    it('改回截斷後提醒消失', () => {
        const dpFields = renderWithFields();
        expect(screen.getAllByTestId(WARNING_TEST_ID)).toHaveLength(2);
        cleanup();
        renderWithFields((field) => (field.outOfBoundsStrategy ? { ...field, outOfBoundsStrategy: 'clip' } : field));
        expect(dpFields.length).toBeGreaterThan(0);
        expect(screen.queryAllByTestId(WARNING_TEST_ID)).toHaveLength(0);
    });

    it('「邊界溢出處理」之問號說明載明偏差與建議', async () => {
        const dpFields = renderWithFields();
        const wrapField = dpFields.find((field) => field.outOfBoundsStrategy === 'wrap') as DPField;
        const row = screen.getByTestId(`dp-field-row-${wrapField.fieldName}`);
        fireEvent.click(within(row).getByRole('button', { name: /詳細/ }));
        const label = within(row).getByText('邊界溢出處理');
        fireEvent.mouseEnter(label.querySelector('.anticon, svg, [role="img"]') as Element);
        const tooltip = await screen.findByText(/環繞與鏡像可能使平均數、標準差等統計結果產生偏差，建議優先採用截斷/);
        expect(tooltip).toBeTruthy();
    });
});
