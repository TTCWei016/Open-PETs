/**
 * 檔案名稱 (File): csvDownloadBlob.ts
 * 模組功能 (Description): 產生「下載處理後資料」實際寫入磁碟的 CSV 內容（檔頭加上 UTF-8 BOM）。
 *
 * ★ 2026-12-23：後端回傳的 CSV 為無 BOM 之 UTF-8，Windows 版 Excel 直接開啟時會以 Big5 解讀，
 *   中文變成亂碼，且可能併吞其後的逗號造成欄位錯位。
 *   BOM 只加在下載檔；送往後端評估與畫面預覽仍使用原本的 Blob，避免 BOM 併入第一個欄位名稱。
 *   報告登載的「去識別化輸出檔 SHA-256」亦須以本函式的結果計算，才能與使用者取得的檔案相符。
 */

const UTF8_BOM_BYTES = new Uint8Array([0xEF, 0xBB, 0xBF]);

/** 以組合方式加上 BOM，不會把整份 CSV 讀進記憶體 */
export const buildCsvDownloadBlob = (processedCsvBlob: Blob): Blob =>
    new Blob([UTF8_BOM_BYTES, processedCsvBlob], { type: 'text/csv;charset=utf-8;' });
