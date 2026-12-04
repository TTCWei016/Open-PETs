import { test, expect } from '@playwright/test';
import path from 'path';

test.describe('Privacy Toolkit 全流程端到端測試 (E2E Workflow Test)', () => {

  test('測試使用者從登入、新增任務、上傳 CSV 測資、預覽到下載按鈕啟用的完整流程', async ({ page }) => {
    test.setTimeout(180_000);

    // ------------------------------------------------------------------
    // Step 1: 登入驗證 (Login)
    // ------------------------------------------------------------------
    await page.goto('/login');
    await expect(page.getByText('PRIVACY APP')).toBeVisible();

    // ★ 2026-10-27：登入改經後端會員系統，測試帳號（User 角色）由環境變數提供：
    //   E2E_USERNAME／E2E_PASSWORD（以後端 CLI 建立：python -m app.cli.main create-user -u <帳號> -p <密碼> -r user）
    const e2eUsername = process.env.E2E_USERNAME ?? '';
    const e2ePassword = process.env.E2E_PASSWORD ?? '';
    test.skip(!e2eUsername || !e2ePassword, '未設定 E2E_USERNAME／E2E_PASSWORD');
    await page.getByLabel(/帳號|Account/).fill(e2eUsername);
    await page.getByLabel(/密碼|Password/).fill(e2ePassword);
    await page.getByRole('button', { name: /登入系統|Log In/i }).click();

    await page.waitForURL('**/', { timeout: 10000 });
    await expect(page).not.toHaveURL('/login');

    // ------------------------------------------------------------------
    // Step 2: 新增任務並上傳 CSV 測資檔
    // ★ 2026-12-04：登入後先到儀表板，須先點「新增去識別化任務」才會出現上傳區（原腳本假設登入後即可上傳，已與介面不符）。
    //   測資改用 2,000 筆的 mock_privacy_data_large.csv：5 筆的 mock_privacy_data.csv 在預設「加強」保護強度下幾乎全被刪除，
    //   系統依設計不提供下載，流程無法走到最後。
    // ------------------------------------------------------------------
    await page.getByRole('button', { name: /新增去識別化任務/ }).click();
    const csvFilePath = path.resolve('e2e/fixtures/mock_privacy_data_large.csv');
    await page.locator('input[type="file"]').setInputFiles(csvFilePath);
    await expect(page.getByText(/解析成功|筆資料/).first()).toBeVisible({ timeout: 60_000 });

    // ------------------------------------------------------------------
    // Step 3: 屬性分類（套用系統推薦設定）
    // ------------------------------------------------------------------
    const toStep2Btn = page.getByRole('button', { name: /下一步：屬性分類/i });
    await expect(toStep2Btn).toBeVisible();
    await toStep2Btn.click();

    const applyBtn = page.getByRole('button', { name: /套用系統推薦設定/i });
    if (await applyBtn.isVisible()) {
      await applyBtn.click();
      await page.waitForTimeout(500);
    }

    // ------------------------------------------------------------------
    // Step 4: 隱私設定 → 預覽匯出
    // ------------------------------------------------------------------
    const toStep3Btn = page.getByRole('button', { name: /下一步/i }).last();
    await expect(toStep3Btn).toBeEnabled();
    await toStep3Btn.click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /下一步/i }).last().click();

    // 預覽匯出：K-匿名化、三種攻擊與 CAP 由後端執行，風險評估通過後下載按鈕才會啟用
    await expect(page.getByRole('button', { name: /下載處理後資料/ })).toBeEnabled({ timeout: 180_000 });
    await expect(page.getByText('風險評估通過').first()).toBeVisible();
  });

});
