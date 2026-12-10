/**
 * ============================================================================
 * 檔案名稱 (File): useAuthStore.ts
 * 模組功能 (Description): 全域使用者身分認證與 Session 狀態管理 (Zustand Auth Store，提供登入、登出與接續登入等全域驗證狀態控制)
 * ★ 2026-10-27：串接後端會員系統（/api/v1/auth、/api/v1/users），移除前端 Demo 帳號資料庫與「切換測試角色」。
 * 專案名稱 (Project): Privacy Protection Toolkit
 * 規範對照: 符合開發規範 a) ~ e) 識別字命名原則 (消滅單字元變數與含義不明之縮寫) 以及變數撰寫參考 a) ~ h)
 * ============================================================================
 */

import { create } from 'zustand';
import { logSystemEventAndWait } from './useSystemLogStore';
import { getLoginGeneration, memberLogout, restoreMemberSession, setSessionExpiredListener, setPasswordChangeRequiredListener, clearMemberSession } from '../api/authApi';
import { useAuditStore } from './useAuditStore';
import { useSystemLogStore } from './useSystemLogStore';
import { useWorkspaceStore } from './useWorkspaceStore';
import { useUIStore } from './useUIStore';
import { fetchUserPreferences } from '../api/systemApi';
import { clearServerHashPreviewCache } from '../utils/serverHashPreview';

/**
 * ★ 2026-10-29：不論怎麼登出（手動、閒置逾時、登入逾期），都釋放這次登入在瀏覽器裡的資料——
 *   原本只有手動登出會清工作區，閒置逾時被登出後再登入，Step1 仍看得到先前上傳的檔案。
 *   工作區整個還原成初始狀態（下一位登入者可能是別人，K 值、DP 預算等設定也還原）；
 *   只保留後端同步來的閒置登出時間（見 utils/systemSettingsSync.ts），否則登入頁的閒置計時會退回預設。
 */
const releaseSessionData = (): void =>
{
	// ★ 2026-11-06：改用 resetWorkspace——同樣還原初始狀態並保留 sessionTimeout，另會清掉各模組的資料快取
	useWorkspaceStore.getState().resetWorkspace();
	useAuditStore.getState().clearAuditLogs();
	useSystemLogStore.setState({ logs: [], recentlyArrivedIds: [], lastSyncedAt: null, consecutivePollFailures: 0 });
	useUIStore.getState().resetToDefaults();
};

/** ★ 2026-10-29：處理紀錄、介面偏好存後端，登入（或重新整理接續登入）後載入 */
const loadServerDataForUser = (): void =>
{
	void useAuditStore.getState().loadAuditLogs();
	// ★ 2026-10-29：介面偏好依帳號存後端，登入後套用；讀不到時維持目前畫面
	void fetchUserPreferences()
		.then((preferences) => useUIStore.getState().applyUserPreferences(preferences))
		.catch((loadErrorValue) => console.warn('[介面偏好] 載入失敗：', loadErrorValue));
};

// 登出原因：manual 使用者自行登出 | idle 閒置逾時 | expired 登入逾期（後端拒絕換發 token、帳號被停用或刪除）
export type LogoutReason = 'manual' | 'idle' | 'expired';
/**
 * 使用者系統角色型別定義
 * 規範對照: 符合規範 h) 資料結構宣告註記
 */
export type UserRole = 'admin' | 'data_owner'; // 'admin': 系統管理員 | 'data_owner': 資料擁有者

/**
 * 使用者個人基本資料介面
 * 規範對照: 符合規範 h) 資料結構宣告註記，欄位說明置於右方
 */
interface User 
{
	name: string;   // 使用者顯示名稱（★ 2026-10-27 串接後端：後端只有帳號，顯示名稱＝帳號）
	email: string;  // 登入帳號（帳號即 Email，10/16 決議）
	role: UserRole; // 目前「作業身分」（畫面、路由、選單依此判斷；Admin 帳號切換身分時會與 accountRole 不同）
	accountRole?: UserRole; // 帳號在後端的實際角色（不隨切換改變；未帶入時視同 role）。稽核紀錄的操作者角色以此為準
}

/** 作業身分切換後暫存於 sessionStorage 的鍵（重新整理頁面後保留；關閉分頁或登出即清除） */
const WORKING_ROLE_STORAGE_KEY = 'open-pets.workingRole';

const readStoredWorkingRole = (): UserRole | null =>
{
	try { return sessionStorage.getItem(WORKING_ROLE_STORAGE_KEY) === 'data_owner' ? 'data_owner' : null; }
	catch { return null; }
};

const writeStoredWorkingRole = (workingRole: UserRole | null): void =>
{
	try
	{
		if (workingRole === 'data_owner') sessionStorage.setItem(WORKING_ROLE_STORAGE_KEY, workingRole);
		else sessionStorage.removeItem(WORKING_ROLE_STORAGE_KEY);
	}
	catch { /* 瀏覽器禁用儲存空間時僅無法跨重新整理保留，不影響切換本身 */ }
};

/** 帳號在後端的實際角色（取不到 accountRole 時視同目前作業身分） */
export const getAccountRole = (user: Pick<User, 'role' | 'accountRole'> | null | undefined): UserRole =>
	user?.accountRole ?? user?.role ?? 'data_owner';

/**
 * 認證狀態與 Actions 介面
 * 規範對照: 符合規範 h) 資料結構宣告註記
 */
interface AuthState 
{
	isAuthenticated: boolean; // 當前使用者是否已成功認證登入
	user: User | null;        // 當前登入之使用者資料物件 (未登入時為 null)

	/**
	 * 函數名稱: login
	 * 函數功能: 寫入使用者資訊並將系統認證狀態 (isAuthenticated) 切換為已登入 (true)。
	 * 
	 * 輸入參數 (Input):
	 *   - userSessionData (User): 包含姓名、Email 及角色之使用者資料物件
	 * 輸出參數 (Output): 無
	 * 返回值 (Return): void
	 * 呼叫關係 (Call Relations): 被 Login.tsx 頁面登入成功事件調用
	 * 
	 * 規範對照: 符合規範 b) 函數開頭註記完整 5 大要素, c) 確保透過正規 Action 修改全域變數
	 */
	login: (userSessionData: User, loginOptions?: { mustChangePassword?: boolean }) => void;

	/**
	 * 首次登入強制變更密碼：true 時只顯示強制變更密碼畫面（見 App.tsx RequireAuth），不載入伺服器資料、不呼叫其他端點。
	 * 來源：登入／換發回應的 must_change_password，或任一請求收到 ERR_PASSWORD_CHANGE_REQUIRED（登入期間被管理員重設密碼）。
	 */
	mustChangePassword: boolean;

	/** 強制變更密碼完成：解除待變更狀態並載入此次登入延後的伺服器資料 */
	completePasswordChange: () => void;

	/**
	 * 函數名稱: switchWorkingRole
	 * 函數功能: Admin 帳號在「系統管理」與「User 作業」兩種作業身分間切換（2026-12-02 手冊測試回饋：單人使用不必另建 User 帳號）。
	 *   只改前端的作業身分；帳號角色、後端權限與稽核紀錄的操作者帳號都不變。
	 *   切換時一併清空工作區，避免上傳的資料留在另一個身分的畫面。非 Admin 帳號呼叫無效。
	 * 返回值 (Return): 是否已切換（已在該身分、非 Admin 帳號、未登入皆回 false）
	 */
	switchWorkingRole: (targetRole: UserRole) => boolean;

	/**
	 * 函數名稱: logout
	 * 函數功能: 清除全域使用者 Session，還原認證狀態為未登入 (false) 與 user 為 null。
	 * 
	 * 輸入參數 (Input): 無
	 * 輸出參數 (Output): 無
	 * 返回值 (Return): void
	 * 呼叫關係 (Call Relations): 被 Header 導覽列登出按鈕或 useIdleTimeout 閒置逾時被調用
	 * 
	 * 規範對照: 符合規範 b) 函數開頭註記, c) 確保透過正規 Action 修改全域變數
	 */
	logout: (logoutReasonType?: LogoutReason) => void;

	isRestoringSession: boolean;          // 重新整理頁面後，正以 sessionStorage 的 refresh token 向後端接續登入
	lastLogoutReason: LogoutReason | null; // 最近一次登出的原因（登入頁據此顯示「登入已逾期」等提示）

	/**
	 * 函數名稱: restoreSession
	 * 函數功能: 頁面載入時以 refresh token 向後端換發 access token，接續先前的登入（★ 2026-10-27 串接後端會員系統）。
	 * 返回值 (Return): Promise<void>
	 * 呼叫關係 (Call Relations): 被 main.tsx 於應用程式掛載前呼叫一次
	 */
	restoreSession: () => Promise<void>;
}

/**
 * 全域使用者身分認證 Store 實例 (useAuthStore)
 * 規範對照: 符合規範 i) 全域變數/狀態詳細註記
 */
export const useAuthStore = create<AuthState>(
	(setStoreStateAction, getStoreStateAction) => 
	(
		{
			// 初始狀態：未登入，使用者物件為空
			isAuthenticated: false,
			user: null,
			isRestoringSession: false,
			lastLogoutReason: null,
			mustChangePassword: false,
			
			// 實作登入 Action：寫入狀態與使用者物件（帳密驗證已由 authApi.memberLogin 向後端完成）
			login: (userSessionData, loginOptions) => 
			{
				// 新登入一律從帳號本身的角色開始（Admin 先進系統管理），不沿用上一次的作業身分
				const mustChangePasswordValue = loginOptions?.mustChangePassword === true;
				writeStoredWorkingRole(null);
				setStoreStateAction({
					isAuthenticated: true,
					user: { ...userSessionData, accountRole: userSessionData.accountRole ?? userSessionData.role },
					lastLogoutReason: null,
					mustChangePassword: mustChangePasswordValue,
				});
				// ★ 2026-10-29：登入成功、登出改由後端記錄（前端回報可被假造），這裡不再寫日誌
				// 待變更密碼：其他端點一律 403，延後到變更完成後（completePasswordChange）再載入
				if (!mustChangePasswordValue) loadServerDataForUser();
			},

			completePasswordChange: () =>
			{
				if (!getStoreStateAction().mustChangePassword) return;
				setStoreStateAction({ mustChangePassword: false });
				loadServerDataForUser();
			},

			switchWorkingRole: (targetRole) =>
			{
				const currentUser = getStoreStateAction().user;
				if (!currentUser || getAccountRole(currentUser) !== 'admin' || currentUser.role === targetRole) return false;
				useWorkspaceStore.getState().resetWorkspace();
				writeStoredWorkingRole(targetRole);
				setStoreStateAction({ user: { ...currentUser, role: targetRole } });
				return true;
			},
			
			// 實作登出 Action：清空狀態與使用者物件，並於背景通知後端作廢 refresh token
			logout: (logoutReasonType = 'manual') =>
			{
				const loggedOutUserNameString = getStoreStateAction().user?.name ?? 'System';
				// 逾期時 token 已被後端拒絕，只需清本機（也送不出日誌）；閒置逾時先等日誌送達（必要時換發 token）
				//   再呼叫 POST /auth/logout（失敗也一律清除本機；後端記「使用者登出」）
				if (logoutReasonType === 'expired') clearMemberSession();
				else if (logoutReasonType === 'idle')
				{
					const loginGenerationValue = getLoginGeneration();
					void logSystemEventAndWait('WARN', '閒置逾時，系統自動登出', loggedOutUserNameString).finally(() => { void memberLogout(loginGenerationValue); });
				}
				else void memberLogout();
				writeStoredWorkingRole(null);
				setStoreStateAction({ isAuthenticated: false, user: null, lastLogoutReason: logoutReasonType, mustChangePassword: false });
				releaseSessionData();
				clearServerHashPreviewCache(); // ★ 2026-11-04：未登入時取不到的預覽（標為失敗）於下次登入後重新取
			},

			restoreSession: async () =>
			{
				if (getStoreStateAction().isAuthenticated) return;
				setStoreStateAction({ isRestoringSession: true });
				try
				{
					const restoredSession = await restoreMemberSession();
					if (restoredSession)
					{
						// 重新整理頁面後，Admin 帳號沿用切換前的作業身分；非 Admin 帳號一律用帳號角色
						const restoredWorkingRole = restoredSession.role === 'admin' ? (readStoredWorkingRole() ?? 'admin') : restoredSession.role;
						setStoreStateAction({
							isAuthenticated: true,
							user: { name: restoredSession.username, email: restoredSession.username, role: restoredWorkingRole, accountRole: restoredSession.role },
							mustChangePassword: restoredSession.mustChangePassword,
						});
						if (!restoredSession.mustChangePassword) loadServerDataForUser();
					}
				}
				finally
				{
					setStoreStateAction({ isRestoringSession: false });
				}
			},
		}
	)
);

// 帶 token 的請求被後端拒絕換發（refresh token 失效、帳號停用或刪除）→ 自動登出並回到登入頁
setSessionExpiredListener(() =>
{
	if (useAuthStore.getState().isAuthenticated) useAuthStore.getState().logout('expired');
});

// 後端回 ERR_PASSWORD_CHANGE_REQUIRED（使用者登入期間被管理員重設密碼）→ 立即切到強制變更密碼畫面
setPasswordChangeRequiredListener(() =>
{
	if (useAuthStore.getState().isAuthenticated && !useAuthStore.getState().mustChangePassword)
	{
		useAuthStore.setState({ mustChangePassword: true });
	}
});