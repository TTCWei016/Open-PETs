// @vitest-environment jsdom
/**
 * ★ 2026-12-01：長請求的非同步任務模式（src/api/asyncJobs.ts）。
 * 涵蓋：模式旗標、能力偵測與快取、同步退回、小檔直傳、大檔分塊上傳（含重試）、提交只送一次且帶任務編號、
 *   輪詢（排隊→運算→完成）、Range 分段下載與組裝、失敗／任務遺失／取消／逾時的錯誤形狀、JSON 結果。
 */
import axios, { AxiosError } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAsyncJobsMode } from '../../config/featureFlags';
import {
  getAsyncJobCapability, isTransferInterrupted, OUTAGE_TOLERANCE_MS, resetAsyncJobCapabilityCache, runLongRequest, type JobProgressInfo, type LongResponse,
} from '../../api/asyncJobs';
import { isApiRequestCanceled, isApiRequestTimeout, runDifferentialPrivacy } from '../../api/apiService';

const JOB_ID = 'abcdef0123456789abcdef0123456789';
const UPLOAD_ID = '11111111222222223333333344444444';
const UPLOAD_ID_2 = '55555555666666667777777788888888';

interface MockCall { method: string; url: string; data?: unknown; config?: Record<string, unknown> }
type Handler = (call: MockCall) => unknown;

/** 依「方法 + 路徑」安排 axios 假回應；回傳呼叫紀錄 */
const installAxios = (handlers: Record<string, Handler | Handler[]>): MockCall[] => {
  const calls: MockCall[] = [];
  const respond = (method: string) => (url: string, ...rest: unknown[]) => {
    const isBodyMethod = method === 'post' || method === 'put';
    const call: MockCall = { method, url, data: isBodyMethod ? rest[0] : undefined, config: (isBodyMethod ? rest[1] : rest[0]) as Record<string, unknown> | undefined };
    calls.push(call);
    const key = `${method} ${url.replace(/[0-9a-f]{32}/g, ':id').replace(/\/chunks\/\d+/, '/chunks/:n')}`;
    const entry = handlers[key];
    if (!entry) return Promise.reject(new Error(`未安排的呼叫：${key}`));
    const handler = Array.isArray(entry) ? (entry.length > 1 ? entry.shift()! : entry[0]) : entry;
    try {
      const result = handler(call);
      return result instanceof Promise ? result : Promise.resolve(result);
    } catch (error) {
      return Promise.reject(error);
    }
  };
  vi.spyOn(axios, 'get').mockImplementation(respond('get') as never);
  vi.spyOn(axios, 'post').mockImplementation(respond('post') as never);
  vi.spyOn(axios, 'put').mockImplementation(respond('put') as never);
  vi.spyOn(axios, 'delete').mockImplementation(respond('delete') as never);
  return calls;
};

const settings = (asyncJobs: boolean | undefined, chunkMb?: number): Handler => () => ({ data: { async_jobs: asyncJobs, async_chunk_mb: chunkMb } });
const blobResponse = (text: string, status = 206, headers: Record<string, string> = {}) => ({ status, data: new Blob([text]), headers });
const httpError = (status: number, data: unknown) => new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, { status, data, statusText: '', headers: {}, config: {} } as never);
const networkError = () => new AxiosError('Network Error', 'ERR_NETWORK');

const baseArgs = (overrides: Partial<Parameters<typeof runLongRequest<Blob>>[0]> = {}) => ({
  kind: 'dp' as const,
  files: [{ field: 'file', file: new File(['a,b\n1,2\n'], 'data.csv'), filename: 'data.csv' }],
  config: new File(['{}'], 'config.json'),
  responseType: 'blob' as const,
  options: { clientRunId: JOB_ID },
  runSync: vi.fn(async (): Promise<LongResponse<Blob>> => ({ data: new Blob(['sync']), headers: {} })),
  ...overrides,
});

describe('resolveAsyncJobsMode', () => {
  it('執行期設定優先、其次建置旗標、都沒有或不認得時為 auto', () => {
    expect(resolveAsyncJobsMode(undefined, undefined)).toBe('auto');
    expect(resolveAsyncJobsMode('off', 'on')).toBe('off');
    expect(resolveAsyncJobsMode(undefined, 'ON')).toBe('on');
    expect(resolveAsyncJobsMode('  auto ', 'off')).toBe('auto');
    expect(resolveAsyncJobsMode('亂寫', 'off')).toBe('off');
    expect(resolveAsyncJobsMode('亂寫', '也不認得')).toBe('auto');
  });
});

describe('能力偵測與模式選擇', () => {
  beforeEach(() => { resetAsyncJobCapabilityCache(); vi.unstubAllGlobals(); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); delete (globalThis as { __OPEN_PETS_CONFIG__?: unknown }).__OPEN_PETS_CONFIG__; });

  it('後端沒有 async_jobs 欄位（舊後端）→ 退回同步，不碰 /jobs', async () => {
    const calls = installAxios({ 'get /api/v1/settings': settings(undefined) });
    const args = baseArgs();
    const response = await runLongRequest(args);
    expect(args.runSync).toHaveBeenCalledTimes(1);
    expect(await response.data.text?.() ?? 'sync').toBe('sync');
    expect(calls.map((call) => call.url)).toEqual(['/api/v1/settings']);
  });

  it('設定查詢只做一次（快取）；查詢失敗不快取、退回同步，下一次再試', async () => {
    const calls = installAxios({ 'get /api/v1/settings': [() => { throw networkError(); }, settings(false, 32)] });
    await runLongRequest(baseArgs());
    await runLongRequest(baseArgs());
    await runLongRequest(baseArgs());
    expect(calls.filter((call) => call.url === '/api/v1/settings')).toHaveLength(2); // 第一次失敗不快取；第二次成功後快取
  });

  it('旗標 off：一律同步，連設定都不查', async () => {
    (globalThis as { __OPEN_PETS_CONFIG__?: unknown }).__OPEN_PETS_CONFIG__ = { asyncJobs: 'off' };
    const calls = installAxios({});
    const args = baseArgs();
    await runLongRequest(args);
    expect(args.runSync).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
    expect((await getAsyncJobCapability()).enabled).toBe(false);
  });

  it('後端回報分塊大小（MB）', async () => {
    installAxios({ 'get /api/v1/settings': settings(true, 8) });
    expect(await getAsyncJobCapability()).toEqual({ enabled: true, chunkBytes: 8 * 1024 * 1024 });
  });
});

describe('非同步流程', () => {
  beforeEach(() => { resetAsyncJobCapabilityCache(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  /** 安排一個會依序回報 queued → running → done 的後端 */
  const happyHandlers = (resultText: string, extra: Record<string, Handler | Handler[]> = {}): Record<string, Handler | Handler[]> => ({
    'get /api/v1/settings': settings(true, 0.00005), // ≈ 52 位元組一塊
    'post /api/v1/jobs/dp': () => ({ data: { job_id: JOB_ID, state: 'queued' } }),
    'get /api/v1/jobs/:id': [
      () => ({ data: { state: 'queued', queue_position: 2, elapsed_seconds: 1 } }),
      () => ({ data: { state: 'running', elapsed_seconds: 5 } }),
      () => ({ data: { state: 'done', result_size: new Blob([resultText]).size } }),
    ],
    'get /api/v1/jobs/:id/result': () => blobResponse(resultText, 206, {
      'X-Budget-Report': '{"consumed_epsilon":1}', 'Content-Disposition': "attachment; filename=\"dp_data.csv\"", 'X-Run-Id': 'run-1', 'Content-Type': 'text/csv',
    }),
    'delete /api/v1/jobs/:id': () => ({ status: 204 }),
    ...extra,
  });

  const flush = async (milliseconds = 30_000) => { await vi.advanceTimersByTimeAsync(milliseconds); };

  it('小檔直傳：提交一次（任務編號放在 X-Client-Run-Id）→ 輪詢排隊/運算/完成 → 取回結果與小寫標頭，並釋放任務', async () => {
    const calls = installAxios(happyHandlers('姓名,年齡\n甲,30\n'));
    const progress: JobProgressInfo[] = [];
    const pending = runLongRequest(baseArgs({ options: { clientRunId: JOB_ID, onJobProgress: (info) => progress.push(info) } }));
    await flush();
    const response = await pending;

    const submit = calls.find((call) => call.url === '/api/v1/jobs/dp')!;
    expect(calls.filter((call) => call.url === '/api/v1/jobs/dp')).toHaveLength(1);
    expect((submit.config?.headers as Record<string, string>)['X-Client-Run-Id']).toBe(JOB_ID);
    const form = submit.data as FormData;
    expect((form.get('file') as File).name).toBe('data.csv');
    expect((form.get('config') as File).name).toBe('config.json');
    expect(form.get('file_upload_id')).toBeNull();
    expect(calls.some((call) => call.url === '/api/v1/uploads')).toBe(false); // 小檔不走分塊上傳

    expect(await (response.data as Blob).text?.()).toBeDefined();
    expect(response.headers['x-budget-report']).toBe('{"consumed_epsilon":1}');
    expect(response.headers['content-disposition']).toContain('dp_data.csv');
    expect(response.headers['x-run-id']).toBe('run-1');
    expect(progress.map((info) => info.phase)).toEqual(expect.arrayContaining(['queued', 'running', 'downloading']));
    expect(progress.find((info) => info.phase === 'queued')?.queuePosition).toBe(2);
    expect(calls.some((call) => call.method === 'delete')).toBe(true);
  });

  it('大檔分塊上傳：切塊、依序 PUT、complete 後以 file_upload_id 提交（不再附檔案本身）', async () => {
    const big = new File(['x'.repeat(120)], 'big.csv');
    const calls = installAxios(happyHandlers('結果', {
      'post /api/v1/uploads': () => ({ data: { upload_id: UPLOAD_ID, chunk_bytes: 50, total_chunks: 3 } }),
      'put /api/v1/uploads/:id/chunks/:n': () => ({ status: 204 }),
      'post /api/v1/uploads/:id/complete': () => ({ data: { size: 120 } }),
    }));
    const uploaded: number[] = [];
    const pending = runLongRequest(baseArgs({ files: [{ field: 'file', file: big, filename: 'big.csv' }], options: { clientRunId: JOB_ID, onUploadProgress: (loaded) => uploaded.push(loaded) } }));
    await flush();
    await pending;

    const puts = calls.filter((call) => call.method === 'put');
    expect(puts.map((call) => call.url)).toEqual([`/api/v1/uploads/${UPLOAD_ID}/chunks/0`, `/api/v1/uploads/${UPLOAD_ID}/chunks/1`, `/api/v1/uploads/${UPLOAD_ID}/chunks/2`]);
    expect(puts.map((call) => (call.data as Blob).size)).toEqual([50, 50, 20]);
    expect(calls.find((call) => call.url === `/api/v1/uploads/${UPLOAD_ID}/complete`)?.data).toEqual({ total_chunks: 3 });
    const form = calls.find((call) => call.url === '/api/v1/jobs/dp')!.data as FormData;
    expect(form.get('file_upload_id')).toBe(UPLOAD_ID);
    expect(form.get('file')).toBeNull();
    expect(uploaded.at(-1)).toBe(120);
  });

  it('單塊網路錯誤自動重試；4xx 不重試', async () => {
    let attempts = 0;
    installAxios(happyHandlers('結果', {
      'post /api/v1/uploads': () => ({ data: { upload_id: UPLOAD_ID, chunk_bytes: 100 } }),
      'put /api/v1/uploads/:id/chunks/:n': () => { attempts += 1; if (attempts === 1) throw networkError(); return { status: 204 }; },
      'post /api/v1/uploads/:id/complete': () => ({ data: { size: 100 } }),
    }));
    const pending = runLongRequest(baseArgs({ files: [{ field: 'file', file: new File(['x'.repeat(100)], 'a.csv'), filename: 'a.csv' }] }));
    await flush();
    await pending;
    expect(attempts).toBe(2);

    let rejected = 0;
    installAxios(happyHandlers('結果', {
      'post /api/v1/uploads': () => ({ data: { upload_id: UPLOAD_ID_2, chunk_bytes: 100 } }),
      'put /api/v1/uploads/:id/chunks/:n': () => { rejected += 1; throw httpError(429, { error_code: 'ERR_BUSY' }); },
    }));
    const failing = runLongRequest(baseArgs({ files: [{ field: 'file', file: new File(['x'.repeat(100)], 'a.csv'), filename: 'a.csv' }] }));
    const assertion = expect(failing).rejects.toMatchObject({ response: { status: 429 } });
    await flush();
    await assertion;
    expect(rejected).toBe(1);
  });

  it('Range 分段下載：每段一個請求、依序組裝，只在第一段取標頭', async () => {
    const parts = ['ABCDEFGHI', 'JKLMNOPQR', 'ST'];
    let partIndex = 0;
    const ranges: string[] = [];
    installAxios(happyHandlers('', {
      'get /api/v1/settings': settings(true, 0.000009), // ≈ 9 位元組一段（輸入檔 8 位元組仍直傳）
      'get /api/v1/jobs/:id': () => ({ data: { state: 'done', result_size: 20 } }),
      'get /api/v1/jobs/:id/result': (call) => {
        ranges.push(String((call.config?.headers as Record<string, string>).Range));
        return blobResponse(parts[partIndex++], 206, partIndex === 1 ? { 'X-Quality-Report': '{"k":1}' } : {});
      },
    }));
    const pending = runLongRequest(baseArgs());
    await flush();
    const response = await pending;
    expect(ranges).toEqual(['bytes=0-8', 'bytes=9-17', 'bytes=18-26']);
    expect(response.headers['x-quality-report']).toBe('{"k":1}');
    expect((response.data as Blob).size).toBe(20);
  });

  it('JSON 結果（風險評估）：解析成物件', async () => {
    installAxios(happyHandlers('', {
      'post /api/v1/jobs/risk-dp': () => ({ data: { job_id: JOB_ID, state: 'queued' } }),
      'get /api/v1/jobs/:id': () => ({ data: { state: 'done', result_size: 30 } }),
      'get /api/v1/jobs/:id/result': () => blobResponse('{"singling_out_risk":0.01,"elapsed_seconds":3}', 206, { 'Content-Type': 'application/json' }),
    }));
    const pending = runLongRequest<{ singling_out_risk: number }>({ ...baseArgs(), kind: 'risk-dp', responseType: 'json' } as never);
    await flush();
    const response = await pending;
    expect(response.data).toEqual({ singling_out_risk: 0.01, elapsed_seconds: 3 });
  });

  it('任務失敗：丟出與同步端點相同形狀的錯誤（response.status、data.error_code、message）', async () => {
    installAxios(happyHandlers('', {
      'get /api/v1/jobs/:id': () => ({ data: { state: 'failed', error: { http_status: 422, error_code: 'ERR_DP_INVALID_BUDGET', message: '預算不合法', recommendations: ['調大 ε'] } } }),
    }));
    const pending = runLongRequest(baseArgs());
    const assertion = expect(pending).rejects.toMatchObject({ response: { status: 422, data: { error_code: 'ERR_DP_INVALID_BUDGET', message: '預算不合法', recommendations: ['調大 ε'] } } });
    await flush();
    await assertion;
  });

  it('輪詢遇 404：視為任務遺失（伺服器可能重新啟動），帶白話訊息', async () => {
    installAxios(happyHandlers('', {
      'get /api/v1/jobs/:id': () => { throw httpError(404, { error_code: 'ERR_JOB_NOT_FOUND' }); },
    }));
    const pending = runLongRequest(baseArgs());
    const assertion = expect(pending).rejects.toMatchObject({ response: { status: 404, data: { error_code: 'ERR_JOB_NOT_FOUND', message: expect.stringContaining('重新啟動') } } });
    await flush();
    await assertion;
  });

  it('輪詢時的網路錯誤容忍幾次，持續失敗才放棄', async () => {
    let polls = 0;
    installAxios(happyHandlers('結果', {
      'get /api/v1/jobs/:id': () => { polls += 1; if (polls <= 3) throw networkError(); return { data: { state: 'done', result_size: 6 } }; },
    }));
    const pending = runLongRequest(baseArgs());
    await flush(60_000);
    await pending;
    expect(polls).toBe(4);

    installAxios(happyHandlers('結果', { 'get /api/v1/jobs/:id': () => { throw networkError(); } }));
    const failing = runLongRequest(baseArgs());
    const assertion = expect(failing).rejects.toMatchObject({ code: 'ERR_NETWORK' });
    await flush(OUTAGE_TOLERANCE_MS + 60_000);
    await assertion;
  });

  describe('網路中斷的容忍（2026-12-01 的 500 萬筆實測：運算完成後下載途中本機網路斷數分鐘）', () => {
    /** 從現在起 downMs 毫秒內呼叫都失敗（沒有回應），之後恢復 */
    const outageFor = (downMs: number, then: Handler): Handler => {
      const recoverAt = Date.now() + downMs;
      return (call) => { if (Date.now() < recoverAt) throw networkError(); return then(call); };
    };

    it('輪詢中斷 2 分鐘後恢復：繼續輪詢並取回結果', async () => {
      installAxios(happyHandlers('結果', {
        'get /api/v1/jobs/:id': outageFor(120_000, () => ({ data: { state: 'done', result_size: new Blob(['結果']).size } })),
      }));
      const pending = runLongRequest(baseArgs());
      await flush(OUTAGE_TOLERANCE_MS);
      const response = await pending;
      expect(await (response.data as Blob).text()).toBe('結果');
    });

    it('結果下載中斷 2 分鐘後恢復：只重抓該段，不重新計算', async () => {
      let resultCalls = 0;
      const calls = installAxios(happyHandlers('結果', {
        'get /api/v1/jobs/:id': () => ({ data: { state: 'done', result_size: new Blob(['結果']).size } }),
        'get /api/v1/jobs/:id/result': outageFor(120_000, () => { resultCalls += 1; return blobResponse('結果', 206, { 'Content-Type': 'text/csv' }); }),
      }));
      const pending = runLongRequest(baseArgs());
      await flush(OUTAGE_TOLERANCE_MS);
      await pending;
      expect(resultCalls).toBe(1);
      expect(calls.filter((call) => call.method === 'post' && call.url.includes('/jobs/')).length).toBe(1);
    });

    it('分塊上傳中斷 2 分鐘後恢復：從失敗的那一塊繼續', async () => {
      let delivered = 0;
      installAxios(happyHandlers('結果', {
        'post /api/v1/uploads': () => ({ data: { upload_id: UPLOAD_ID, chunk_bytes: 100 } }),
        'put /api/v1/uploads/:id/chunks/:n': outageFor(120_000, () => { delivered += 1; return { status: 204 }; }),
        'post /api/v1/uploads/:id/complete': () => ({ data: { size: 100 } }),
      }));
      const pending = runLongRequest(baseArgs({ files: [{ field: 'file', file: new File(['x'.repeat(100)], 'a.csv'), filename: 'a.csv' }] }));
      await flush(OUTAGE_TOLERANCE_MS);
      await pending;
      expect(delivered).toBe(1);
    });

    describe('慢網路：嘗試本身很久、中途斷線（2026-12-02 的 500 萬筆複測，上行 1～4 Mbps）', () => {
      const MIB = 1024 * 1024;
      const oneChunkFile = () => ({ files: [{ field: 'file', file: new File(['x'.repeat(100)], 'a.csv'), filename: 'a.csv' }] });
      const uploadHandlers = (put: Handler) => ({
        'post /api/v1/uploads': () => ({ data: { upload_id: UPLOAD_ID, chunk_bytes: 100 } }),
        'put /api/v1/uploads/:id/chunks/:n': put,
        'post /api/v1/uploads/:id/complete': () => ({ data: { size: 100 } }),
      });
      /** 一次嘗試：先回報已傳 uploadedBytes，過 durationMs 後失敗（網路層錯誤） */
      const slowFailingAttempt = (durationMs: number, uploadedBytes: number): Handler => (call) => {
        const onProgress = call.config?.onUploadProgress as ((event: { loaded: number }) => void) | undefined;
        onProgress?.({ loaded: uploadedBytes });
        return new Promise((_resolve, reject) => setTimeout(() => reject(new AxiosError('Network Error', 'ERR_NETWORK')), durationMs));
      };

      it('每次嘗試傳了一大段才斷線：容忍窗重新計算，累計超過 10 分鐘仍繼續，最後成功', async () => {
        let attempts = 0;
        installAxios(happyHandlers('結果', uploadHandlers((call) => {
          attempts += 1;
          if (attempts <= 4) return slowFailingAttempt(200_000, 2 * MIB)(call); // 4 次 × 200 秒＝ 13 分鐘 > 容忍窗 10 分鐘
          return { status: 204 };
        })));
        const pending = runLongRequest(baseArgs(oneChunkFile()));
        await flush(OUTAGE_TOLERANCE_MS * 3);
        await pending;
        expect(attempts).toBe(5);
      });

      it('嘗試很久而且完全沒傳出資料就斷線：照舊用容忍窗放棄（不因這次修正而永遠重試）', async () => {
        let attempts = 0;
        installAxios(happyHandlers('結果', uploadHandlers((call) => { attempts += 1; return slowFailingAttempt(200_000, 0)(call); })));
        const failing = runLongRequest(baseArgs(oneChunkFile()));
        const assertion = expect(failing).rejects.toMatchObject({ code: 'ERR_NETWORK' });
        await flush(OUTAGE_TOLERANCE_MS * 3);
        await assertion;
        expect(attempts).toBeLessThanOrEqual(4); // 第 1 次失敗後起算 10 分鐘：每次失敗相隔約 200 秒＋退避，第 4 次失敗時已超過
        expect(isTransferInterrupted(await failing.catch((error) => error))).toBe(true);
      });

      it('放棄時在錯誤上留記號（畫面據此顯示「資料傳輸中斷」而不是「後端沒有回應」）；有回應的 4xx 不留記號', async () => {
        installAxios(happyHandlers('結果', uploadHandlers(() => { throw networkError(); })));
        const failing = runLongRequest(baseArgs(oneChunkFile()));
        const assertion = expect(failing).rejects.toSatisfy((error: unknown) => isTransferInterrupted(error));
        await flush(OUTAGE_TOLERANCE_MS * 2);
        await assertion;

        installAxios(happyHandlers('結果', uploadHandlers(() => { throw httpError(413, { error_code: 'ERR_PAYLOAD_TOO_LARGE' }); })));
        const rejected = await runLongRequest(baseArgs(oneChunkFile())).catch((error) => error);
        expect(isTransferInterrupted(rejected)).toBe(false);
      });

      it('有進展的失敗連續太多次仍會放棄（上限 12 次），不會永遠重試', async () => {
        let attempts = 0;
        installAxios(happyHandlers('結果', uploadHandlers((call) => { attempts += 1; return slowFailingAttempt(10_000, 2 * MIB)(call); })));
        const failing = runLongRequest(baseArgs(oneChunkFile()));
        const assertion = expect(failing).rejects.toMatchObject({ code: 'ERR_NETWORK' });
        await flush(30 * 60_000);
        await assertion;
        expect(attempts).toBe(12);
      });

      it('上傳塊的單次逾時依塊大小放大（32 MB 塊 ≥ 9 分鐘），小塊維持 5 分鐘', async () => {
        const timeouts: number[] = [];
        installAxios(happyHandlers('結果', {
          'get /api/v1/settings': settings(true, 32),
          'post /api/v1/uploads': () => ({ data: { upload_id: UPLOAD_ID, chunk_bytes: 32 * MIB } }),
          'put /api/v1/uploads/:id/chunks/:n': (call) => { timeouts.push(Number(call.config?.timeout)); return { status: 204 }; },
          'post /api/v1/uploads/:id/complete': () => ({ data: { size: 32 * MIB + 10 } }),
        }));
        const big = new File([new Uint8Array(32 * MIB + 10)], 'big.csv');
        const pending = runLongRequest(baseArgs({ files: [{ field: 'file', file: big, filename: 'big.csv' }] }));
        await flush();
        await pending;
        expect(timeouts[0]).toBeGreaterThanOrEqual(8.5 * 60_000);
        expect(timeouts[0]).toBeLessThanOrEqual(15 * 60_000);
        expect(timeouts[1]).toBe(5 * 60_000); // 最後一塊只有 10 位元組
      });

      it('整段期限從上傳完成後才起算：上傳比 timeoutMs 久也不會在上傳完成後立刻逾時', async () => {
        installAxios(happyHandlers('結果', uploadHandlers(() => new Promise((resolve) => setTimeout(() => resolve({ status: 204 }), 60_000)))));
        const pending = runLongRequest(baseArgs({ ...oneChunkFile(), options: { clientRunId: JOB_ID, timeoutMs: 20_000 } }));
        await flush(120_000);
        const response = await pending;
        expect(await (response.data as Blob).text()).toBe('結果');
      });
    });

    it('提交遇到 502 重試：用同一個任務編號重送（後端冪等），最後只有一個任務', async () => {
      let submits = 0;
      const ids: string[] = [];
      installAxios(happyHandlers('結果', {
        'post /api/v1/jobs/dp': (call) => {
          submits += 1;
          ids.push(String((call.config?.headers as Record<string, string>)['X-Client-Run-Id']));
          if (submits === 1) throw httpError(502, null);
          return { data: { job_id: JOB_ID, state: 'queued' } };
        },
      }));
      const pending = runLongRequest(baseArgs());
      await flush();
      await pending;
      expect(submits).toBe(2);
      expect(new Set(ids)).toEqual(new Set([JOB_ID]));
    });

    it('下載一直失敗：撐過容忍時間才放棄，丟出原本的網路錯誤', async () => {
      installAxios(happyHandlers('結果', {
        'get /api/v1/jobs/:id': () => ({ data: { state: 'done', result_size: 6 } }),
        'get /api/v1/jobs/:id/result': () => { throw networkError(); },
      }));
      const failing = runLongRequest(baseArgs());
      const assertion = expect(failing).rejects.toMatchObject({ code: 'ERR_NETWORK' });
      await flush(OUTAGE_TOLERANCE_MS + 60_000);
      await assertion;
    });

    it('取消時立刻停止等待重試', async () => {
      installAxios(happyHandlers('結果', { 'get /api/v1/jobs/:id': () => { throw networkError(); } }));
      const controller = new AbortController();
      const failing = runLongRequest(baseArgs({ options: { clientRunId: JOB_ID, signal: controller.signal } }));
      const assertion = expect(failing).rejects.toSatisfy(isApiRequestCanceled);
      await flush(5_000);
      controller.abort();
      await flush(1_000);
      await assertion;
    });
  });

  it('取消：中止輪詢、丟出可被 isApiRequestCanceled 辨識的錯誤，並盡力釋放後端任務', async () => {
    const calls = installAxios(happyHandlers('', { 'get /api/v1/jobs/:id': () => ({ data: { state: 'running', elapsed_seconds: 1 } }) }));
    const controller = new AbortController();
    const pending = runLongRequest(baseArgs({ options: { clientRunId: JOB_ID, signal: controller.signal } }));
    const assertion = pending.catch((error) => error);
    await flush(4000);
    controller.abort();
    await flush(1000);
    const error = await assertion;
    expect(isApiRequestCanceled(error)).toBe(true);
    expect(calls.some((call) => call.method === 'delete')).toBe(true);
  });

  it('整段流程超過期限：丟出可被 isApiRequestTimeout 辨識的逾時錯誤', async () => {
    installAxios(happyHandlers('', { 'get /api/v1/jobs/:id': () => ({ data: { state: 'running', elapsed_seconds: 1 } }) }));
    const pending = runLongRequest(baseArgs({ options: { clientRunId: JOB_ID, timeoutMs: 20_000 } }));
    const assertion = pending.catch((error) => error);
    await flush(40_000);
    expect(isApiRequestTimeout(await assertion)).toBe(true);
  });

  it('沒有指定 clientRunId 時自己產生 32 碼十六進位編號', async () => {
    const calls = installAxios(happyHandlers('結果'));
    const pending = runLongRequest(baseArgs({ options: {} }));
    await flush();
    await pending;
    const header = (calls.find((call) => call.url === '/api/v1/jobs/dp')!.config?.headers as Record<string, string>)['X-Client-Run-Id'];
    expect(header).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('apiService 接上新入口後，同步模式的行為不變', () => {
  beforeEach(() => { resetAsyncJobCapabilityCache(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('後端沒有非同步能力：runDifferentialPrivacy 仍以同一份 FormData 呼叫 /api/v1/dp，解析預算報告與檔名', async () => {
    const calls = installAxios({
      'get /api/v1/settings': settings(undefined),
      'post /api/v1/dp': () => ({ data: new Blob(['a']), headers: { 'x-budget-report': '{"consumed_epsilon":2,"per_column":[]}', 'content-disposition': "attachment; filename=\"dp_x.csv\"" } }),
    });
    const result = await runDifferentialPrivacy(new File(['a'], 'x.csv'), new File(['{}'], 'c.json'), { clientRunId: JOB_ID, timeoutMs: 1234 });
    expect(result.success).toBe(true);
    expect(result.filename).toBe('dp_x.csv');
    const post = calls.find((call) => call.url === '/api/v1/dp')!;
    expect((post.data as FormData).get('file')).toBeInstanceOf(File);
    expect((post.data as FormData).get('config')).toBeInstanceOf(File);
    expect(post.config).toMatchObject({ responseType: 'blob', timeout: 1234 });
    expect((post.config?.headers as Record<string, string>)['X-Client-Run-Id']).toBe(JOB_ID);
  });

  it('後端有非同步能力：runDifferentialPrivacy 走任務流程並回傳同樣的結果形狀', async () => {
    vi.useFakeTimers();
    try {
      const calls = installAxios({
        'get /api/v1/settings': settings(true, 32),
        'post /api/v1/jobs/dp': () => ({ data: { job_id: JOB_ID, state: 'queued' } }),
        'get /api/v1/jobs/:id': () => ({ data: { state: 'done', result_size: 1 } }),
        'get /api/v1/jobs/:id/result': () => blobResponse('a', 206, { 'X-Budget-Report': '{"consumed_epsilon":2,"per_column":[]}', 'Content-Disposition': "attachment; filename=\"dp_x.csv\"" }),
        'delete /api/v1/jobs/:id': () => ({ status: 204 }),
      });
      const pending = runDifferentialPrivacy(new File(['a'], 'x.csv'), new File(['{}'], 'c.json'), { clientRunId: JOB_ID });
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await pending;
      expect(result.success).toBe(true);
      expect(result.report?.consumed_epsilon).toBe(2);
      expect(result.filename).toBe('dp_x.csv');
      expect(calls.some((call) => call.url === '/api/v1/dp')).toBe(false); // 沒有打同步端點
    } finally {
      vi.useRealTimers();
    }
  });
});
