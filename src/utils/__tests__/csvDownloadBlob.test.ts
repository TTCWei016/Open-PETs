/**
 * ★ 2026-12-23：下載的 CSV 無 BOM，Windows 版 Excel 直接開啟時中文亂碼且欄位錯位；
 *   下載檔加上 BOM，並確認處理流程以同一份內容計算輸出檔 SHA-256。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { buildCsvDownloadBlob } from '../csvDownloadBlob';
import { computeFileFingerprints } from '../auditIntegrity';

const CSV_TEXT = 'addr_city_cd,gender_cd\n金門縣,1\n';
const EXPECTED_BYTES = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(CSV_TEXT, 'utf-8')]);

describe('buildCsvDownloadBlob：下載的 CSV 帶 UTF-8 BOM', () => {
    it('檔頭只加一個 BOM，其餘內容不變，原本的 Blob 不受影響', async () => {
        const processedBlob = new Blob([CSV_TEXT], { type: 'text/csv' });
        const downloadBlob = buildCsvDownloadBlob(processedBlob);
        expect(Buffer.from(await downloadBlob.arrayBuffer()).equals(EXPECTED_BYTES)).toBe(true);
        expect(downloadBlob.type).toContain('text/csv');
        expect(Buffer.from(await processedBlob.arrayBuffer()).equals(Buffer.from(CSV_TEXT, 'utf-8'))).toBe(true);
    });

    it('輸出檔指紋等於使用者取得之檔案的 SHA-256', async () => {
        const fingerprints = await computeFileFingerprints({ outputFile: buildCsvDownloadBlob(new Blob([CSV_TEXT])) });
        expect(fingerprints.outputFileSha256).toBe(createHash('sha256').update(EXPECTED_BYTES).digest('hex'));
    });

    it('下載與輸出檔指紋兩處都使用加上 BOM 的內容', () => {
        const readSource = (relativePath: string) => readFileSync(new URL(relativePath, import.meta.url), 'utf-8');
        expect(readSource('../../features/step4_result/Step4_Result.tsx')).toContain('triggerBlobDownload(buildCsvDownloadBlob(processedCsvBlob)');
        expect(readSource('../../features/step4_result/usePipelineRunner.ts')).toMatch(/outputFile: finalCsvBlobData \? buildCsvDownloadBlob\(finalCsvBlobData\)/);
    });
});
