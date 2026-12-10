// @vitest-environment jsdom
/**
 * 首次登入強制變更密碼（前端）：authApi 解析與狀態、useAuthStore 閘門、強制變更密碼畫面。
 * 規格見 docs/requirements/force-password-change.md。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp } from 'antd';
import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';

import {
	__memberHttpClientForTest, __resetMemberApiStateForTest, setPasswordChangeRequiredListener,
	memberLogin, restoreMemberSession, listMemberAccounts, changeOwnPassword, createMemberAccount, resetMemberPassword,
	normalizeMemberAccount, isPasswordChangePending, REFRESH_TOKEN_STORAGE_KEY,
} from '../../api/authApi';
import { useAuthStore } from '../../store/useAuthStore';
import { useAuditStore } from '../../store/useAuditStore';
import ForcePasswordChange from '../../features/login/ForcePasswordChange';

Object.defineProperty(window, 'matchMedia', {
	writable: true,
	value: vi.fn().mockImplementation(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })),
});
class MockResizeObserver { observe(): void {} unobserve(): void {} disconnect(): void {} }
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
// 畫面文字以程式內建的中文預設值為準（不載入語系檔）
vi.mock('react-i18next', () => ({
	useTranslation: () => ({ t: (key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : key) }),
}));

// 登入後的資料載入走網路：以 mock 隔開，並用 spy 驗證「待變更時不載入」
vi.mock('../../api/systemApi', async (importOriginal) =>
{
	const original = await importOriginal<typeof import('../../api/systemApi')>();
	return { ...original, fetchUserPreferences: vi.fn(async () => ({})) };
});

type FakeRoute = (config: InternalAxiosRequestConfig) => { status: number; data?: unknown };

const toBase64Url = (jsonText: string): string =>
	btoa(Array.from(new TextEncoder().encode(jsonText), (byteValue) => String.fromCharCode(byteValue)).join('')).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const makeJwt = (payloadObj: Record<string, unknown>): string => `h.${toBase64Url(JSON.stringify(payloadObj))}.s`;

const requestLog: { method: string; url: string; data: unknown }[] = [];

const installFakeBackend = (routeFn: FakeRoute): void =>
{
	__memberHttpClientForTest.defaults.adapter = async (config) =>
	{
		const bodyValue = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
		requestLog.push({ method: (config.method || 'get').toUpperCase(), url: config.url || '', data: bodyValue });
		const { status, data } = routeFn({ ...config, data: bodyValue });
		const responseObj: AxiosResponse = { status, statusText: String(status), data, headers: new AxiosHeaders({}), config };
		if (status >= 200 && status < 300) return responseObj;
		throw new AxiosError(`HTTP ${status}`, 'ERR_BAD_RESPONSE', config, null, responseObj);
	};
};

const PENDING_ERROR = { error_code: 'ERR_PASSWORD_CHANGE_REQUIRED', message: '須先變更密碼' };
const pendingLoginResponse = (extra: Record<string, unknown> = {}) => ({
	status: 200,
	data: { access_token: makeJwt({ sub: 'temp', role: 'user' }), refresh_token: 'r1', username: 'temp', role: 'user', must_change_password: true, ...extra },
});

beforeEach(() =>
{
	__resetMemberApiStateForTest();
	window.sessionStorage.clear();
	requestLog.length = 0;
	useAuthStore.setState({ isAuthenticated: false, user: null, mustChangePassword: false });
});

describe('authApi：待變更密碼狀態', () =>
{
	it('登入回應 must_change_password 為真：session 帶出旗標，且不以 GET /users 探測角色', async () =>
	{
		installFakeBackend((config) => config.url === '/auth/login' ? pendingLoginResponse() : { status: 403, data: PENDING_ERROR });
		const sessionObj = await memberLogin('temp', 'pw');
		expect(sessionObj).toEqual({ username: 'temp', role: 'data_owner', mustChangePassword: true });
		expect(isPasswordChangePending()).toBe(true);
		expect(requestLog.map((logItem) => logItem.url)).toEqual(['/auth/login']);
	});

	it('舊版後端（回應沒有該欄位）視為不須變更', async () =>
	{
		installFakeBackend(() => ({ status: 200, data: { access_token: makeJwt({ sub: 'u', role: 'user' }), refresh_token: 'r1' } }));
		expect((await memberLogin('u', 'pw')).mustChangePassword).toBe(false);
	});

	it('重新整理接續登入：換發回應的旗標帶回 session', async () =>
	{
		window.sessionStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, 'saved');
		installFakeBackend((config) => config.url === '/auth/refresh'
			? { status: 200, data: { access_token: makeJwt({ sub: 'temp', role: 'user' }), refresh_token: 'r9', must_change_password: true } }
			: { status: 404 });
		expect(await restoreMemberSession()).toEqual({ username: 'temp', role: 'data_owner', mustChangePassword: true });
	});

	it('任一請求收到 ERR_PASSWORD_CHANGE_REQUIRED：通知監聽者並維持錯誤往上拋', async () =>
	{
		const listenerFn = vi.fn();
		setPasswordChangeRequiredListener(listenerFn);
		installFakeBackend((config) => config.url === '/auth/login'
			? { status: 200, data: { access_token: makeJwt({ sub: 'u', role: 'admin' }), refresh_token: 'r1', username: 'u', role: 'admin' } }
			: { status: 403, data: PENDING_ERROR });
		await memberLogin('u', 'pw');
		await expect(listMemberAccounts()).rejects.toMatchObject({ status: 403, errorCode: 'ERR_PASSWORD_CHANGE_REQUIRED' });
		expect(listenerFn).toHaveBeenCalledTimes(1);
		expect(isPasswordChangePending()).toBe(true);
	});

	it('變更密碼成功後解除待變更狀態', async () =>
	{
		installFakeBackend((config) =>
		{
			if (config.url === '/auth/login') return pendingLoginResponse();
			if (config.url === '/auth/refresh') return { status: 200, data: { access_token: makeJwt({ sub: 'temp', role: 'user' }), refresh_token: 'r2', must_change_password: true } };
			return { status: 200, data: { message: '密碼已變更。' } };
		});
		await memberLogin('temp', 'pw');
		expect(isPasswordChangePending()).toBe(true);
		await changeOwnPassword('pw', 'New@Password123');
		expect(isPasswordChangePending()).toBe(false);
	});

	it('變更密碼失敗時維持待變更狀態', async () =>
	{
		installFakeBackend((config) =>
		{
			if (config.url === '/auth/login') return pendingLoginResponse();
			if (config.url === '/auth/refresh') return { status: 200, data: { access_token: makeJwt({ sub: 'temp', role: 'user' }), refresh_token: 'r2', must_change_password: true } };
			return { status: 401, data: { error_code: 'ERR_UNAUTHORIZED', message: '帳號或密碼錯誤。' } };
		});
		await memberLogin('temp', 'pw');
		await expect(changeOwnPassword('wrong', 'New@Password123')).rejects.toMatchObject({ status: 401 });
		expect(isPasswordChangePending()).toBe(true);
	});

	it('帳號清單：解析 must_change_password', () =>
	{
		expect(normalizeMemberAccount({ username: 'a', role: 'user', must_change_password: true })?.mustChangePassword).toBe(true);
		expect(normalizeMemberAccount({ username: 'b', role: 'user' })?.mustChangePassword).toBe(false);
	});

	it('建立帳號／重設密碼：預設不送欄位（由後端預設為強制），明示 false 才送出', async () =>
	{
		installFakeBackend((config) => config.url === '/auth/login'
			? { status: 200, data: { access_token: makeJwt({ sub: 'adm', role: 'admin' }), refresh_token: 'r1', username: 'adm', role: 'admin' } }
			: { status: 200, data: {} });
		await memberLogin('adm', 'pw');
		await createMemberAccount('x', 'Pw@123456789', 'data_owner');
		await createMemberAccount('svc', 'Pw@123456789', 'data_owner', false);
		await resetMemberPassword('x', 'Pw@123456789');
		await resetMemberPassword('x', 'Pw@123456789', false);
		const bodies = requestLog.filter((logItem) => logItem.url.startsWith('/users')).map((logItem) => logItem.data as Record<string, unknown>);
		expect(bodies[0]).not.toHaveProperty('must_change_password');
		expect(bodies[1]).toMatchObject({ must_change_password: false });
		expect(bodies[2]).not.toHaveProperty('must_change_password');
		expect(bodies[3]).toMatchObject({ must_change_password: false });
	});
});

describe('useAuthStore：待變更密碼閘門', () =>
{
	const user = { name: 'temp', email: 'temp', role: 'data_owner' as const };

	it('待變更登入：不載入伺服器資料；變更完成後才載入', () =>
	{
		const loadAuditLogsSpy = vi.fn(async () => undefined);
		useAuditStore.setState({ loadAuditLogs: loadAuditLogsSpy } as never);
		useAuthStore.getState().login(user, { mustChangePassword: true });
		expect(useAuthStore.getState().mustChangePassword).toBe(true);
		expect(loadAuditLogsSpy).not.toHaveBeenCalled();

		useAuthStore.getState().completePasswordChange();
		expect(useAuthStore.getState().mustChangePassword).toBe(false);
		expect(loadAuditLogsSpy).toHaveBeenCalledTimes(1);
	});

	it('一般登入：照常載入，旗標為假', () =>
	{
		const loadAuditLogsSpy = vi.fn(async () => undefined);
		useAuditStore.setState({ loadAuditLogs: loadAuditLogsSpy } as never);
		useAuthStore.getState().login(user);
		expect(useAuthStore.getState().mustChangePassword).toBe(false);
		expect(loadAuditLogsSpy).toHaveBeenCalledTimes(1);
	});

	it('已登入期間收到 ERR_PASSWORD_CHANGE_REQUIRED：切到待變更狀態', async () =>
	{
		// beforeEach 的 __resetMemberApiStateForTest 會清掉 useAuthStore 於載入時註冊的監聽者，故重載兩個模組讓註冊重新發生
		vi.resetModules();
		const { notifyPasswordChangeRequired } = await import('../../api/authApi');
		const { useAuthStore: freshAuthStore } = await import('../../store/useAuthStore');
		freshAuthStore.getState().login(user);
		expect(freshAuthStore.getState().mustChangePassword).toBe(false);
		notifyPasswordChangeRequired();
		expect(freshAuthStore.getState().mustChangePassword).toBe(true);
	});

	it('登出後旗標歸零', () =>
	{
		useAuthStore.getState().login(user, { mustChangePassword: true });
		useAuthStore.getState().logout('expired');
		expect(useAuthStore.getState().mustChangePassword).toBe(false);
		expect(useAuthStore.getState().isAuthenticated).toBe(false);
	});
});

describe('ForcePasswordChange 畫面', () =>
{
	const renderScreen = () => render(<AntdApp><ForcePasswordChange /></AntdApp>);

	const fill = async (oldPassword: string, newPassword: string, confirmPassword: string) =>
	{
		const inputs = document.querySelectorAll<HTMLInputElement>('input[type="password"]');
		expect(inputs).toHaveLength(3);
		await userEvent.type(inputs[0], oldPassword);
		await userEvent.type(inputs[1], newPassword);
		await userEvent.type(inputs[2], confirmPassword);
	};

	beforeEach(() =>
	{
		useAuthStore.getState().login({ name: 'temp', email: 'temp', role: 'data_owner' }, { mustChangePassword: true });
	});

	it('顯示提示與帳號，並提供登出', () =>
	{
		renderScreen();
		expect(screen.getByText('首次登入或密碼經管理員重設，須先變更密碼才能使用系統。')).toBeTruthy();
		expect(screen.getByText('temp')).toBeTruthy();
		expect(screen.getByRole('button', { name: /登出/ })).toBeTruthy();
	});

	it('新密碼與目前密碼相同：顯示錯誤，不送出', async () =>
	{
		installFakeBackend(() => ({ status: 200, data: {} }));
		renderScreen();
		await fill('Same@Password123', 'Same@Password123', 'Same@Password123');
		await userEvent.click(screen.getByRole('button', { name: /變更密碼並繼續/ }));
		await screen.findByText('新密碼不能與目前密碼相同！');
		expect(requestLog.filter((logItem) => logItem.url === '/auth/password')).toHaveLength(0);
		expect(useAuthStore.getState().mustChangePassword).toBe(true);
	});

	it('兩次輸入不一致：顯示錯誤，不送出', async () =>
	{
		installFakeBackend(() => ({ status: 200, data: {} }));
		renderScreen();
		await fill('Old@Password123', 'New@Password123', 'Other@Password123');
		await userEvent.click(screen.getByRole('button', { name: /變更密碼並繼續/ }));
		await screen.findByText('兩次輸入的密碼不一致！');
		expect(requestLog.filter((logItem) => logItem.url === '/auth/password')).toHaveLength(0);
	});

	it('目前密碼錯誤（401）：標示在目前密碼欄，仍停在待變更', async () =>
	{
		installFakeBackend((config) =>
		{
			if (config.url === '/auth/refresh') return { status: 200, data: { access_token: makeJwt({ sub: 'temp', role: 'user' }), refresh_token: 'r2', must_change_password: true } };
			return { status: 401, data: { error_code: 'ERR_UNAUTHORIZED', message: '帳號或密碼錯誤。' } };
		});
		window.sessionStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, 'r1');
		renderScreen();
		await fill('Wrong@Password1', 'New@Password123', 'New@Password123');
		await userEvent.click(screen.getByRole('button', { name: /變更密碼並繼續/ }));
		await screen.findByText('目前密碼不正確');
		expect(useAuthStore.getState().mustChangePassword).toBe(true);
	});

	it('變更成功：呼叫後端並解除待變更狀態', async () =>
	{
		installFakeBackend((config) => config.url === '/auth/refresh'
			? { status: 200, data: { access_token: makeJwt({ sub: 'temp', role: 'user' }), refresh_token: 'r2', must_change_password: true } }
			: { status: 200, data: { message: '密碼已變更。' } });
		window.sessionStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, 'r1');
		renderScreen();
		await fill('Old@Password123', 'New@Password123', 'New@Password123');
		await userEvent.click(screen.getByRole('button', { name: /變更密碼並繼續/ }));
		await waitFor(() => expect(useAuthStore.getState().mustChangePassword).toBe(false));
		const changeCall = requestLog.find((logItem) => logItem.url === '/auth/password');
		expect(changeCall?.data).toMatchObject({ current_password: 'Old@Password123', new_password: 'New@Password123' });
	});
});
