/**
 * ============================================================================
 * 檔案名稱 (File): asyncJobs.ts
 * 模組功能 (Description): 長請求的「非同步任務」模式：分塊上傳 → 提交 → 輪詢 → 分段下載（★ 2026-12-01）
 * ============================================================================
 * 為什麼：經 cloudflared 等公開通道連線時，單一 HTTP 請求超過約 100 秒就會被中斷（524）；算的是「等後端回應」的時間，上傳與下載的傳輸時間不算（實測單次上傳 200 秒、下載 266 秒都完成）；
 *   100 萬～500 萬筆的處理與資料傳輸都會超過。後端新增 /api/v1/jobs 與 /api/v1/uploads（見 backend/app/api/jobs_router.py），
 *   這裡把六個長請求（前處理、K-匿名、差分隱私、三個風險評估）拆成很多個短請求：
 *
 *     大檔 POST /uploads → PUT /uploads/{id}/chunks/{n}（每塊 ≤ async_chunk_mb）→ POST /uploads/{id}/complete
 *     POST /jobs/{kind}（提交，立刻回 202）→ GET /jobs/{id}（輪詢）→ GET /jobs/{id}/result（Range 分段）→ DELETE（釋放）
 *
 * 對呼叫端透明：回傳與 axios.post 相同形狀 { data, headers }（標頭鍵一律小寫），錯誤也是帶 response.status／response.data
 *   的 AxiosError，apiService 的各 run* 函式、usePipelineRunner、describePipelineError 都不必改。
 *
 * 模式選擇（見 featureFlags.resolveAsyncJobsMode）：旗標 asyncJobs＝auto（預設）時，後端 GET /settings 回報 async_jobs 才使用；
 *   舊後端沒有這個欄位就退回原本的同步請求；off 一律同步。
 *
 * 安全重試：任務編號就是 X-Client-Run-Id，後端對「同一帳號重送同一個編號」回傳既有任務、不重複建立；
 *   所以 401 換發憑證後攔截器重送提交、或網路中斷後重送，都不會跑兩次。
 * ============================================================================
 */
import axios, { AxiosError, AxiosHeaders, CanceledError, type AxiosProgressEvent, type AxiosResponse } from 'axios';
import { resolveAsyncJobsMode } from '../config/featureFlags';

export type AsyncJobKind = 'preprocess' | 'k-anonymity' | 'dp' | 'risk-k-anonymity' | 'risk-dp' | 'risk-cap';

export type JobProgressPhase = 'uploading' | 'queued' | 'running' | 'downloading';

export interface JobProgressInfo {
  phase: JobProgressPhase;
  /** uploading／downloading：已傳位元組與總位元組 */
  loadedBytes?: number;
  totalBytes?: number;
  /** queued：第幾位（從 1 起） */
  queuePosition?: number | null;
  /** queued／running：任務已經過的秒數 */
  elapsedSeconds?: number;
}

/** 與 apiService.ApiRequestOptions 結構相同（apiService 的介面繼承本介面） */
export interface AsyncRequestOptions {
  signal?: AbortSignal;
  /** 這一輪運算的識別碼（X-Client-Run-Id）；非同步模式下同時是任務編號 */
  clientRunId?: string;
  timeoutMs?: number;
  onUploadProgress?: (loadedBytes: number, totalBytes: number | undefined) => void;
  /** 非同步模式專用：上傳／排隊／運算／下載的進度（同步模式不會呼叫） */
  onJobProgress?: (info: JobProgressInfo) => void;
}

export interface LongRequestFile {
  /** multipart 欄位名（file／original／processed） */
  field: string;
  file: Blob;
  filename: string;
}

export interface LongResponse<T> {
  data: T;
  /** 同步模式為 axios 的標頭物件；非同步模式為小寫鍵的普通物件。兩者都可用小寫鍵取值 */
  headers: Record<string, unknown>;
}

const MB = 1024 * 1024;
/** /settings 沒給分塊大小（或旗標強制 on）時的預設值，與後端預設一致 */
export const DEFAULT_ASYNC_CHUNK_BYTES = 32 * MB;
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const POLL_FIRST_INTERVAL_MS = 1500;
const POLL_MAX_INTERVAL_MS = 5000;
/**
 * 網路中斷的容忍時間：從「連續第一次失敗」算起，超過才放棄。
 * 依據 2026-12-01 的 500 萬筆實測：運算已完成、結果下載到一半時本機網路中斷數分鐘，舊版只重試約 6 秒就放棄，
 * 但後端結果仍留在記憶體（保留期限 10 分鐘、下載中滑動延長）。這些請求（上傳塊、輪詢、Range 下載）都可安全重送。
 * 2026-12-02 由 5 分鐘放寬為 10 分鐘（與後端結果保留期限一致）：再久，下載段的結果多半已過期，等下去沒有意義；
 * 上傳端的工作階段閒置 30 分鐘才作廢，10 分鐘內恢復網路即可接續。
 */
export const OUTAGE_TOLERANCE_MS = 10 * 60_000;
/** 連續失敗時的等待時間（毫秒）：逐步拉長到 30 秒，之後固定 */
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];
const retryDelayMs = (failureIndex: number): number => RETRY_DELAYS_MS[Math.min(failureIndex, RETRY_DELAYS_MS.length - 1)];
/**
 * 「有進展的失敗」（這次嘗試已經傳了 PROGRESS_MIN_BYTES 以上才中斷）會重新計算容忍窗，最多連續這麼多次。
 * 依據 2026-12-02 的 500 萬筆經通道複測：上行只有 1～4 Mbps 時，32 MB 一塊要 1～4 分鐘，嘗試本身就會耗掉容忍窗，
 * 連續兩次中途斷線（HTTP/2 protocol error）就放棄，但其實連線一直有在傳資料。
 */
const MAX_PROGRESS_RETRIES = 12;
const PROGRESS_MIN_BYTES = MB;
/** 單次傳輸（上傳塊、下載段）的逾時：以「至少 0.5 Mbps」估算，介於 5～15 分鐘；32 MB 約 9 分鐘 */
const MIN_THROUGHPUT_BYTES_PER_SECOND = 62_500;
const transferTimeoutMs = (bytes: number): number =>
  Math.min(15 * 60_000, Math.max(5 * 60_000, Math.ceil(bytes / MIN_THROUGHPUT_BYTES_PER_SECOND) * 1000));

/**
 * 重試用盡（網路中斷超過容忍時間，或有進展的失敗連續太多次）而放棄時，在錯誤上留記號；
 * 畫面據此顯示「網路連線不穩」而不是誤導的「後端超過 N 分鐘沒有回應」（傳輸逾時的 axios 錯誤長得和整體逾時一樣）。
 */
const TRANSFER_INTERRUPTED_FLAG = 'openPetsTransferInterrupted';
const markTransferInterrupted = <E>(error: E): E => {
  if (error && typeof error === 'object') (error as Record<string, unknown>)[TRANSFER_INTERRUPTED_FLAG] = true;
  return error;
};
export const isTransferInterrupted = (error: unknown): boolean =>
  !!error && typeof error === 'object' && (error as Record<string, unknown>)[TRANSFER_INTERRUPTED_FLAG] === true;

/** 沒有回應（網路中斷、DNS 失敗、連線被重設）或 5xx（含通道的 502／530）才值得重試；有回應的 4xx 是確定的答案 */
const isRetryableFailure = (error: unknown): boolean => {
  if (axios.isCancel(error) || (error as { name?: string }).name === 'CanceledError') return false;
  const status = (error as AxiosError).response?.status;
  return !(typeof status === 'number' && status < 500);
};

export interface AsyncJobCapability {
  enabled: boolean;
  chunkBytes: number;
}

// ============================================================================
// 能力偵測（模組層快取）
// ============================================================================
let capabilityPromise: Promise<AsyncJobCapability> | null = null;

/** 測試用：清掉能力快取 */
export const resetAsyncJobCapabilityCache = (): void => { capabilityPromise = null; };

const readEnvAsyncJobsValue = (): string | undefined => {
  const envValue = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ASYNC_JOBS;
  return envValue;
};

const readRuntimeAsyncJobsValue = (): string | undefined =>
  (globalThis as unknown as { __OPEN_PETS_CONFIG__?: { asyncJobs?: string } }).__OPEN_PETS_CONFIG__?.asyncJobs;

/** 後端有沒有非同步任務能力、分塊多大；旗標為 off 一律停用，on 不查詢直接採用預設分塊 */
export const getAsyncJobCapability = (): Promise<AsyncJobCapability> => {
  const mode = resolveAsyncJobsMode(readRuntimeAsyncJobsValue(), readEnvAsyncJobsValue());
  if (mode === 'off') return Promise.resolve({ enabled: false, chunkBytes: DEFAULT_ASYNC_CHUNK_BYTES });
  if (mode === 'on') return Promise.resolve({ enabled: true, chunkBytes: DEFAULT_ASYNC_CHUNK_BYTES });
  if (!capabilityPromise) {
    capabilityPromise = axios.get<{ async_jobs?: boolean; async_chunk_mb?: number }>('/api/v1/settings', { timeout: 15_000 })
      .then((response) => {
        const enabled = response.data?.async_jobs === true;
        const chunkMb = Number(response.data?.async_chunk_mb);
        return { enabled, chunkBytes: Number.isFinite(chunkMb) && chunkMb > 0 ? Math.floor(chunkMb * MB) : DEFAULT_ASYNC_CHUNK_BYTES };
      })
      .catch((): AsyncJobCapability => {
        capabilityPromise = null; // 查詢失敗不快取：下一次再試；這一次退回同步
        return { enabled: false, chunkBytes: DEFAULT_ASYNC_CHUNK_BYTES };
      });
  }
  return capabilityPromise;
};

// ============================================================================
// 工具
// ============================================================================
const randomRunId = (): string => {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const raw = cryptoApi?.randomUUID ? cryptoApi.randomUUID() : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;
  return raw.replace(/-/g, '').padEnd(32, '0').slice(0, 32);
};

const sleep = (milliseconds: number, signal?: AbortSignal): Promise<void> => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) { reject(new CanceledError()); return; }
  const onAbort = (): void => { clearTimeout(timer); reject(new CanceledError()); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, milliseconds);
  signal?.addEventListener('abort', onAbort, { once: true });
});

const throwIfAborted = (signal?: AbortSignal): void => { if (signal?.aborted) throw new CanceledError(); };

const readBlobAsText = (blob: Blob): Promise<string> => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result ?? ''));
  reader.onerror = () => reject(reader.error ?? new Error('讀取回應失敗'));
  reader.readAsText(blob);
});

/** 建立與 axios 錯誤同形狀的 AxiosError（帶 response.status／data），讓 describePipelineError 照常解析 */
export const buildJobHttpError = (status: number, data: unknown, message: string): AxiosError => new AxiosError(
  message,
  status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
  undefined,
  undefined,
  { status, statusText: '', data, headers: {}, config: { headers: new AxiosHeaders() } } as AxiosResponse
);

/** 與 apiService.isApiRequestTimeout 判斷相容的逾時錯誤 */
const buildTimeoutError = (timeoutMs: number): AxiosError => new AxiosError(`timeout of ${timeoutMs}ms exceeded`, AxiosError.ECONNABORTED);

const JOB_LOST_MESSAGE = '運算任務不見了（伺服器可能重新啟動，或結果已過期），請重新計算。';

const normalizeHeaders = (headers: unknown): Record<string, unknown> => {
  const source = (headers && typeof (headers as { toJSON?: unknown }).toJSON === 'function'
    ? (headers as { toJSON: () => Record<string, unknown> }).toJSON()
    : headers) as Record<string, unknown> | undefined;
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source ?? {})) normalized[key.toLowerCase()] = value;
  return normalized;
};

/** 傳給 task 的回報器：這次嘗試已經傳了一定量的資料時呼叫 markProgress（讓中途斷線不被當成「完全沒進展的中斷」） */
interface RetryAttempt { markProgress: () => void }

/**
 * 重送一個可安全重複的請求（上傳塊、完成上傳、提交、Range 下載）：網路錯誤與 5xx 以退避重試，
 * 從第一次失敗起撐過 OUTAGE_TOLERANCE_MS（或整體期限）才放棄；有回應的 4xx 與取消立刻丟出。
 * 若失敗的那次嘗試已經有進展（markProgress），容忍窗從這次失敗重新計算，退避也從頭開始；
 * 這樣的「有進展的失敗」連續超過 MAX_PROGRESS_RETRIES 次仍放棄，避免永遠重試。
 */
const withRetries = async <T>(task: (attempt: RetryAttempt) => Promise<T>, signal?: AbortSignal, deadline?: number): Promise<T> => {
  let outageStartedAt: number | null = null;
  let backoffIndex = 0;
  let progressRetries = 0;
  for (;;) {
    throwIfAborted(signal);
    let progressed = false;
    try {
      return await task({ markProgress: () => { progressed = true; } });
    } catch (error) {
      if (!isRetryableFailure(error)) throw error;
      const now = Date.now();
      if (progressed) {
        outageStartedAt = now;
        backoffIndex = 0;
        progressRetries += 1;
      } else {
        outageStartedAt ??= now;
      }
      const outageExpired = now - outageStartedAt >= OUTAGE_TOLERANCE_MS;
      const pastDeadline = deadline !== undefined && now >= deadline;
      if (outageExpired || pastDeadline || progressRetries >= MAX_PROGRESS_RETRIES) throw markTransferInterrupted(error);
      await sleep(retryDelayMs(backoffIndex), signal);
      backoffIndex += 1;
    }
  }
};

// ============================================================================
// 分塊上傳
// ============================================================================
const uploadInChunks = async (
  file: Blob,
  filename: string,
  chunkBytes: number,
  signal: AbortSignal | undefined,
  reportLoaded: (loadedBytes: number) => void
): Promise<string> => {
  const created = await withRetries(() => axios.post<{ upload_id: string; chunk_bytes: number }>(
    '/api/v1/uploads', { size: file.size, filename }, { signal, timeout: 60_000 }
  ), signal);
  const uploadId = created.data.upload_id;
  // 以後端宣告的塊大小為準（本機與後端設定可能不同）
  const effectiveChunkBytes = created.data.chunk_bytes > 0 ? created.data.chunk_bytes : chunkBytes;
  const totalChunks = Math.max(1, Math.ceil(file.size / effectiveChunkBytes));
  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * effectiveChunkBytes;
    const piece = file.slice(start, Math.min(file.size, start + effectiveChunkBytes));
    await withRetries((attempt) => axios.put(`/api/v1/uploads/${uploadId}/chunks/${index}`, piece, {
      signal,
      timeout: transferTimeoutMs(piece.size),
      headers: { 'Content-Type': 'application/octet-stream' },
      onUploadProgress: (progressEvent: AxiosProgressEvent) => {
        if (progressEvent.loaded >= PROGRESS_MIN_BYTES) attempt.markProgress();
        reportLoaded(start + progressEvent.loaded);
      },
    }), signal);
    reportLoaded(start + piece.size);
  }
  await withRetries(() => axios.post(`/api/v1/uploads/${uploadId}/complete`, { total_chunks: totalChunks }, { signal, timeout: 5 * 60_000 }), signal);
  return uploadId;
};

// ============================================================================
// 主流程
// ============================================================================
interface JobStatusBody {
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  queue_position?: number | null;
  elapsed_seconds?: number;
  result_size?: number;
  run_id?: string | null;
  error?: { http_status?: number; error_code?: string; message?: string; recommendations?: unknown };
}

const bestEffortDelete = (jobId: string): void => {
  axios.delete(`/api/v1/jobs/${jobId}`, { timeout: 15_000 }).catch(() => { /* 釋放失敗不影響結果；後端也會自動過期 */ });
};

const runAsyncJob = async <T>(
  kind: AsyncJobKind,
  files: LongRequestFile[],
  config: File,
  responseType: 'blob' | 'json',
  options: AsyncRequestOptions | undefined,
  chunkBytes: number
): Promise<LongResponse<T>> => {
  const signal = options?.signal;
  const jobId = options?.clientRunId ?? randomRunId();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // 期限涵蓋「提交→運算→下載」；上傳另有自己的重試規則與進展判斷，所以上傳完成後才重新起算。
  // （2026-12-02 複測：上行 1～4 Mbps 時 396 MB 要上傳 20～30 分鐘，若連上傳一起算，上傳完就已經逾時）
  let deadline = Date.now() + timeoutMs;
  const totalFileBytes = files.reduce((sum, item) => sum + item.file.size, 0);
  const reportUpload = (loadedBytes: number): void => {
    options?.onUploadProgress?.(loadedBytes, totalFileBytes);
    options?.onJobProgress?.({ phase: 'uploading', loadedBytes, totalBytes: totalFileBytes });
  };
  const timeLeft = (): number => Math.max(1000, deadline - Date.now());

  try {
    // ① 上傳：超過一塊的大檔分塊上傳，小檔直接隨提交送出
    const formData = new FormData();
    let uploadedBase = 0;
    const directBytes: number[] = [];
    for (const item of files) {
      throwIfAborted(signal);
      if (item.file.size > chunkBytes) {
        const baseBeforeThisFile = uploadedBase;
        const uploadId = await uploadInChunks(item.file, item.filename, chunkBytes, signal, (loaded) => reportUpload(baseBeforeThisFile + loaded));
        formData.append(`${item.field}_upload_id`, uploadId);
        uploadedBase += item.file.size;
      } else {
        formData.append(item.field, item.file, item.filename);
        directBytes.push(item.file.size);
      }
    }
    formData.append('config', config, config.name);
    deadline = Date.now() + timeoutMs;

    // ② 提交（任務編號＝X-Client-Run-Id；後端對同一個編號重送是冪等的，所以網路中斷時可以安全重送）
    const directTotal = directBytes.reduce((sum, size) => sum + size, 0);
    const submitted = await withRetries(() => axios.post<{ job_id: string; state: JobStatusBody['state'] }>(
      `/api/v1/jobs/${kind}`, formData,
      {
        signal, timeout: Math.min(timeLeft(), 10 * 60_000),
        headers: { 'X-Client-Run-Id': jobId },
        onUploadProgress: (progressEvent: AxiosProgressEvent) => {
          if (directTotal > 0) reportUpload(uploadedBase + Math.min(progressEvent.loaded, directTotal));
        },
      }
    ), signal, deadline);
    const submittedJobId = submitted.data.job_id || jobId;

    // ③ 輪詢
    let intervalMs = POLL_FIRST_INTERVAL_MS;
    let consecutiveFailures = 0;
    let outageStartedAt = 0;
    let status: JobStatusBody | null = null;
    for (;;) {
      throwIfAborted(signal);
      if (Date.now() > deadline) throw buildTimeoutError(timeoutMs);
      try {
        const polled = await axios.get<JobStatusBody>(`/api/v1/jobs/${submittedJobId}`, { signal, timeout: 30_000 });
        consecutiveFailures = 0;
        status = polled.data;
      } catch (error) {
        if (axios.isCancel(error) || (error as { name?: string }).name === 'CanceledError') throw error;
        const httpStatus = (error as AxiosError).response?.status;
        if (httpStatus === 404) throw buildJobHttpError(404, { error_code: 'ERR_JOB_NOT_FOUND', message: JOB_LOST_MESSAGE }, JOB_LOST_MESSAGE);
        if (!isRetryableFailure(error)) throw error;
        if (consecutiveFailures === 0) outageStartedAt = Date.now();
        // 連續失敗（網路中斷、502／530）：以退避等待，撐過 OUTAGE_TOLERANCE_MS 才放棄
        if (Date.now() - outageStartedAt >= OUTAGE_TOLERANCE_MS) throw markTransferInterrupted(error);
        await sleep(retryDelayMs(consecutiveFailures), signal);
        consecutiveFailures += 1;
        continue;
      }
      if (status.state === 'done') break;
      if (status.state === 'failed' || status.state === 'cancelled') {
        const failure = status.error ?? {};
        const httpStatus = failure.http_status ?? (status.state === 'cancelled' ? 499 : 500);
        const message = failure.message ?? '運算失敗。';
        throw buildJobHttpError(httpStatus, { error_code: failure.error_code, message, recommendations: failure.recommendations }, message);
      }
      options?.onJobProgress?.({
        phase: status.state === 'queued' ? 'queued' : 'running',
        queuePosition: status.queue_position ?? null,
        elapsedSeconds: status.elapsed_seconds,
      });
      await sleep(intervalMs, signal);
      intervalMs = Math.min(POLL_MAX_INTERVAL_MS, Math.round(intervalMs * 1.3));
    }

    // ④ 分段下載（Range）：每段失敗只重抓該段
    const totalBytes = status.result_size ?? 0;
    const segments: Blob[] = [];
    let resultHeaders: Record<string, unknown> = {};
    let downloaded = 0;
    for (;;) {
      throwIfAborted(signal);
      const rangeStart = downloaded;
      const rangeEnd = rangeStart + chunkBytes - 1;
      const part: AxiosResponse<Blob> = await withRetries((attempt) => axios.get<Blob>(`/api/v1/jobs/${submittedJobId}/result`, {
        signal, timeout: transferTimeoutMs(chunkBytes), responseType: 'blob', headers: { Range: `bytes=${rangeStart}-${rangeEnd}` },
        onDownloadProgress: (progressEvent: AxiosProgressEvent) => { if (progressEvent.loaded >= PROGRESS_MIN_BYTES) attempt.markProgress(); },
      }), signal, deadline);
      if (rangeStart === 0) resultHeaders = normalizeHeaders(part.headers);
      segments.push(part.data);
      downloaded += part.data.size;
      options?.onJobProgress?.({ phase: 'downloading', loadedBytes: downloaded, totalBytes });
      // 伺服器若忽略 Range 直接回整份（200），或已收齊，就結束
      if (part.status === 200 || downloaded >= totalBytes || part.data.size === 0) break;
    }
    const resultBlob = new Blob(segments, { type: String(resultHeaders['content-type'] ?? 'application/octet-stream') });
    bestEffortDelete(submittedJobId);
    const data = (responseType === 'json' ? JSON.parse(await readBlobAsText(resultBlob)) : resultBlob) as T;
    return { data, headers: resultHeaders };
  } catch (error) {
    // 取消、逾時或失敗：盡力通知後端釋放（取消運算本身由呼叫端經 cancelBackendRun 處理）
    bestEffortDelete(jobId);
    throw error;
  }
};

/**
 * 長請求的統一入口：後端支援非同步任務就走「上傳→提交→輪詢→下載」，否則（舊後端、旗標 off、能力查詢失敗）執行 runSync（原本的 axios.post）。
 */
export const runLongRequest = async <T>(args: {
  kind: AsyncJobKind;
  files: LongRequestFile[];
  config: File;
  responseType: 'blob' | 'json';
  options?: AsyncRequestOptions;
  runSync: () => Promise<LongResponse<T>>;
}): Promise<LongResponse<T>> => {
  const capability = await getAsyncJobCapability();
  if (!capability.enabled) return args.runSync();
  return runAsyncJob<T>(args.kind, args.files, args.config, args.responseType, args.options, capability.chunkBytes);
};
