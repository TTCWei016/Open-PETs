/**
 * 檔案名稱 (File): featureFlags.ts
 * 模組功能 (Description): 暫時關閉、程式保留的畫面功能開關；本機／內網模式的畫面差異。
 */

/**
 * 執行期設定：由 index.html 先載入的 /runtime-config.js 設定 window.__OPEN_PETS_CONFIG__。
 *   - Docker 單一映像檔：後端依環境變數 OPEN_PETS_MODE（local／lan，舊值 offline 視為 local；線上 online 已移除）動態產生，
 *     同一份映像檔、同一份前端建置，使用者啟動時選模式（見 docker/openpets_server.py）。
 *   - 其他部署（nginx 版 Demo 站、npm run dev）：public/runtime-config.js 內容為空物件，
 *     退回下方的「建置旗標」，行為與加入執行期設定之前完全相同。
 */
export interface RuntimeConfig
{
	// local＝本機（一台電腦）；lan＝內網（同一個內網的多台電腦）；offline 是 local 的舊名稱，仍接受。
	// 線上（online）模式已移除：容器設成 online 會拒絕啟動，前端不會再收到這個值。
	mode?: 'local' | 'offline' | 'lan';
	// ★ 2026-12-01：長請求的非同步任務模式（見 api/asyncJobs.ts）。auto（預設）＝後端回報支援才使用；on＝不查詢直接使用；off＝一律同步。
	asyncJobs?: 'auto' | 'on' | 'off';
}

export type AsyncJobsMode = 'auto' | 'on' | 'off';

/**
 * 非同步任務模式：執行期設定（window.__OPEN_PETS_CONFIG__.asyncJobs）優先，其次建置旗標 VITE_ASYNC_JOBS，
 * 都沒有或值不認得時為 auto。純函式，方便單元測試。
 */
export const resolveAsyncJobsMode = (runtimeValue: string | undefined, envValue: string | undefined): AsyncJobsMode =>
{
	const normalize = (value: string | undefined): AsyncJobsMode | null =>
	{
		const lowered = (value ?? '').trim().toLowerCase();
		return lowered === 'auto' || lowered === 'on' || lowered === 'off' ? lowered : null;
	};
	return normalize(runtimeValue) ?? normalize(envValue) ?? 'auto';
};

export interface ResolvedFlags
{
	isOfflineMode: boolean;
	showSystemLogTab: boolean;
}

/**
 * 合併執行期設定與建置旗標（純函式，方便單元測試）。
 * @param runtimeConfig - window.__OPEN_PETS_CONFIG__（可能是空物件）
 * @param buildTarget - 建置時的 VITE_BUILD_TARGET（容器映像檔以 desktop 模式建置）
 */
export const resolveFlags = (runtimeConfig: RuntimeConfig, buildTarget: string | undefined): ResolvedFlags =>
{
	const isDesktopBuild = buildTarget === 'desktop';
	// 本機（local／舊名 offline）隱藏多人使用才需要的畫面（例如系統維運日誌）；內網（lan）顯示
	const isOfflineMode = runtimeConfig.mode ? (runtimeConfig.mode === 'local' || runtimeConfig.mode === 'offline') : isDesktopBuild;
	return { isOfflineMode, showSystemLogTab: !isOfflineMode };
};

const runtimeConfig: RuntimeConfig = (globalThis as unknown as { __OPEN_PETS_CONFIG__?: RuntimeConfig }).__OPEN_PETS_CONFIG__ ?? {};
const resolvedFlags = resolveFlags(runtimeConfig, import.meta.env.VITE_BUILD_TARGET);

/**
 * ★ 2026-10-28：`vite build --mode desktop` 建置（Dockerfile 以此建置容器映像檔）。
 *   帳號由使用者第一次啟動時以 create-admin 自建。
 * ★ 2026-11-10：改為「離線模式」，可由執行期設定覆蓋（Docker 單一映像檔）。IS_DESKTOP_BUILD 為舊名稱，保留相容。
 */
export const IS_OFFLINE_MODE = resolvedFlags.isOfflineMode;
export const IS_DESKTOP_BUILD = IS_OFFLINE_MODE;

/**
 * ★ 2026-10-29（TTC Wei 決定）：系統維運日誌分頁——資料存後端（api/systemApi.ts），內網模式（以及沒有執行期設定的 Demo 站）顯示；本機一台電腦一個人用，隱藏。
 *   維運日誌在兩個版本都照常記錄（系統管理大廳的登入／API 統計由它計算）。
 *   全站維護模式、系統公告同日刪除。
 */
export const SHOW_SYSTEM_LOG_TAB = resolvedFlags.showSystemLogTab;
