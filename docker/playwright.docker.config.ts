// 對運行中的 Docker 容器跑 e2e（e2e/docker_workflow.spec.ts：登入→上傳→K-匿名→下載→列印報告→重新開始；
// e2e/docker_modes.spec.ts：本機／區網模式檢查）：
//   $env:E2E_BASE_URL='http://127.0.0.1:8090'; $env:E2E_USERNAME='...'; $env:E2E_PASSWORD='...'
//   npx playwright test -c docker/playwright.docker.config.ts docker_workflow
// 未設定 E2E_CSV 時，docker_workflow 會自動產生 2 萬列合成資料（內建 5 列範例檔太小，K-匿名必不達標）。
// 測試帳號以 docker exec ... create-user -u <帳號> -p <密碼> -r user 建立。
import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

export default defineConfig({
  ...base,
  testDir: '../e2e',
  use: { ...base.use, baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8080' },
  outputDir: '../test-results-docker',
  reporter: [['list'], ['json', { outputFile: '../test-results-docker/results.json' }]],
});
