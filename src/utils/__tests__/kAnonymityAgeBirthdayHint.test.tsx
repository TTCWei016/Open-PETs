// @vitest-environment jsdom
import React from 'react';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })),
});
class MockResizeObserver { observe(): void {} unobserve(): void {} disconnect(): void {} }
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

const stableTranslation = vi.hoisted(() => ({
    t: (key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : ((fallback as { defaultValue?: string } | undefined)?.defaultValue ?? key))
}));
vi.mock('react-i18next', () => ({ useTranslation: () => stableTranslation }));
vi.mock('echarts-for-react', () => ({ default: () => null }));
const messageMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn() }));
vi.mock('antd', async () => {
    const actual = await vi.importActual<typeof import('antd')>('antd');
    const MockApp = ({ children }: { children: React.ReactNode }) => <>{children}</>;
    MockApp.useApp = () => ({ message: messageMock, modal: { confirm: vi.fn() }, notification: { error: vi.fn(), warning: vi.fn() } });
    return { ...actual, App: MockApp };
});

import KAnonymityMapping from '../../features/step2_mapping/KAnonymityMapping';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';

const setupColumns = (columns: string[], previewData: Record<string, string>[]): void => {
    useWorkspaceStore.setState({
        columns, previewData, dataFile: null, fileName: 'mock.csv', preprocessingRules: {},
        privacyMode: 'k-anonymity', kAnonymityFields: [], kAnonymityHierarchies: [], columnRoles: {}, columnTypes: {}
    } as Partial<ReturnType<typeof useWorkspaceStore.getState>>);
};

// 專家回饋 P-12：年齡與生日可互相推導，生日保留到年會抵銷年齡分組；Step 2 畫面要提醒，不能只寫在手冊
describe('K-匿名 Step 2：年齡與生日並存時的提醒（P-12）', () => {
    afterEach(() => cleanup());

    it('同時有年齡與生日欄位 → 顯示提醒並列出兩個欄位', async () => {
        setupColumns(['age', 'birth_date', 'city'], [{ age: '28', birth_date: '1998-05-12', city: 'A' }]);
        render(<KAnonymityMapping />);
        await waitFor(() => expect(useWorkspaceStore.getState().kAnonymityFields).toHaveLength(3));

        const hint = await screen.findByTestId('kanon-age-birthday-hint');
        expect(hint.textContent).toContain('「age」');
        expect(hint.textContent).toContain('「birth_date」');
        expect(hint.textContent).toContain('擇一保留');
    });

    it('只有生日、沒有年齡 → 不顯示', async () => {
        setupColumns(['birth_date', 'city'], [{ birth_date: '1998-05-12', city: 'A' }]);
        render(<KAnonymityMapping />);
        await waitFor(() => expect(useWorkspaceStore.getState().kAnonymityFields).toHaveLength(2));

        expect(screen.queryByTestId('kanon-age-birthday-hint')).toBeNull();
    });

    it('「message」這類只是含有 age 字樣的欄位不算年齡', async () => {
        setupColumns(['message', 'birth_date'], [{ message: 'x', birth_date: '1998-05-12' }]);
        render(<KAnonymityMapping />);
        await waitFor(() => expect(useWorkspaceStore.getState().kAnonymityFields).toHaveLength(2));

        expect(screen.queryByTestId('kanon-age-birthday-hint')).toBeNull();
    });
});
