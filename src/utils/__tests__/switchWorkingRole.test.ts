// @vitest-environment jsdom
/**
 * ★ 2026-12-02（手冊測試回饋）：Admin 帳號可在「系統管理」與「User 作業」兩種身分間切換，
 *   單人使用不必另建 User 帳號。只改畫面的作業身分，帳號本身的角色（accountRole）不變，
 *   稽核紀錄的操作者角色以 accountRole 為準。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.hoisted(() => {
    Object.defineProperty(window, 'matchMedia', { writable: true, value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) });
});

const restoreMemberSessionMock = vi.hoisted(() => vi.fn());
vi.mock('../../api/authApi', async () => {
    const actual = await vi.importActual<typeof import('../../api/authApi')>('../../api/authApi');
    return { ...actual, memberLogout: vi.fn().mockResolvedValue(undefined), clearMemberSession: vi.fn(), restoreMemberSession: restoreMemberSessionMock };
});
vi.mock('../../api/systemApi', () => ({ postSystemLogs: vi.fn().mockResolvedValue({}), fetchHistory: vi.fn().mockResolvedValue([]), fetchUserPreferences: vi.fn().mockResolvedValue({}), saveUserPreferences: vi.fn().mockResolvedValue({}) }));

import { useAuthStore, getAccountRole } from '../../store/useAuthStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';

const loginAs = (role: 'admin' | 'data_owner'): void => {
    useAuthStore.getState().login({ name: 'who@test.com', email: 'who@test.com', role });
};

describe('Admin 帳號切換作業身分', () => {
    beforeEach(() => {
        sessionStorage.clear();
        useAuthStore.setState({ isAuthenticated: false, user: null });
        useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
    });

    it('登入後 accountRole 與 role 相同，Admin 先進系統管理', () => {
        loginAs('admin');
        const user = useAuthStore.getState().user;
        expect(user?.role).toBe('admin');
        expect(user?.accountRole).toBe('admin');
    });

    it('Admin 可切到 User 作業並切回；帳號角色不變，工作區在切換時清空', () => {
        loginAs('admin');
        useWorkspaceStore.setState({ fileName: 'secret.csv', columns: ['a'], currentStep: 2 } as unknown as Partial<ReturnType<typeof useWorkspaceStore.getState>>);

        expect(useAuthStore.getState().switchWorkingRole('data_owner')).toBe(true);
        expect(useAuthStore.getState().user?.role).toBe('data_owner');
        expect(getAccountRole(useAuthStore.getState().user)).toBe('admin');
        expect(useWorkspaceStore.getState().columns).toEqual([]);

        expect(useAuthStore.getState().switchWorkingRole('admin')).toBe(true);
        expect(useAuthStore.getState().user?.role).toBe('admin');
    });

    it('已在該身分時不動作；非 Admin 帳號無法切換；未登入無效', () => {
        expect(useAuthStore.getState().switchWorkingRole('data_owner')).toBe(false);

        loginAs('admin');
        expect(useAuthStore.getState().switchWorkingRole('admin')).toBe(false);

        loginAs('data_owner');
        expect(useAuthStore.getState().switchWorkingRole('admin')).toBe(false);
        expect(useAuthStore.getState().user?.role).toBe('data_owner');
    });

    it('未帶 accountRole 的舊式 user 物件，getAccountRole 視同 role', () => {
        expect(getAccountRole({ role: 'data_owner' })).toBe('data_owner');
        expect(getAccountRole(null)).toBe('data_owner');
    });

    it('登出後清除暫存身分；下次登入一律從帳號角色開始', () => {
        loginAs('admin');
        useAuthStore.getState().switchWorkingRole('data_owner');
        useAuthStore.getState().logout('manual');
        expect(sessionStorage.getItem('open-pets.workingRole')).toBeNull();

        loginAs('admin');
        expect(useAuthStore.getState().user?.role).toBe('admin');
    });

    it('重新整理後（restoreSession）Admin 沿用切換後的身分', async () => {
        restoreMemberSessionMock.mockResolvedValue({ username: 'who@test.com', role: 'admin' });
        sessionStorage.setItem('open-pets.workingRole', 'data_owner');

        await useAuthStore.getState().restoreSession();

        const user = useAuthStore.getState().user;
        expect(user?.role).toBe('data_owner');
        expect(user?.accountRole).toBe('admin');
    });

    it('重新整理後，非 Admin 帳號不會因暫存值升權或改變', async () => {
        restoreMemberSessionMock.mockResolvedValue({ username: 'u@test.com', role: 'data_owner' });
        sessionStorage.setItem('open-pets.workingRole', 'data_owner');

        await useAuthStore.getState().restoreSession();

        expect(useAuthStore.getState().user?.role).toBe('data_owner');
        expect(useAuthStore.getState().user?.accountRole).toBe('data_owner');
    });
});
