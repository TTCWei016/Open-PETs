# 第三方元件授權檢核與 SBOM 更新機制

本文件說明新增或更新第三方相依套件時，授權盤點與軟體物料清單（SBOM）之維護步驟。文中「現況」欄係依 2.1.0 版儲存庫實際內容據實記載：標示「自動」者已由持續整合（CI）或發版流程執行；標示「人工」者須由維護者自行執行，目前無任何自動檢查會因授權類型而阻擋合併或發版。

## 觸發時機

1. 相依套件異動：Dependabot 提出之更新（`.github/dependabot.yml`），或開發時新增、移除 `package.json`、`backend/pyproject.toml` 之套件。
2. 發版前：推送 `v*` 版本標籤之前。

## 步驟

| 步驟 | 作業內容 | 現況 | 留存 |
|---|---|---|---|
| 1. 偵測異動 | Dependabot 每週檢查 npm（`/`）、Python（uv，`/backend`）、Docker 基底映像（`/docker`）與 GitHub Actions。npm 與 Python 之小版本與修補版各合併為單一更新；大版本不由 Dependabot 提出，須由維護者評估後手動升級。新增套件時，須於合併請求說明用途與授權。 | 自動提出更新。合併請求觸發 `ci.yml`（前端建置、型別檢查、Lint、單元測試；後端 `uv sync --locked` 與 pytest）；異動 `docker/`、`backend/`、`src/`、`package.json`、`package-lock.json` 等路徑者另觸發 `docker-build-check.yml`（映像檔建置與冒煙測試）。該映像檔檢查未列為必須通過之檢查，維護者合併前須自行確認其結果。說明用途與授權之要求為人工作業，無範本強制。 | 合併請求紀錄；`package-lock.json`、`backend/uv.lock` 差異 |
| 2. 授權判讀 | 寬鬆式授權（MIT、BSD、ISC、Apache-2.0 等）可納入；LGPL、MPL 等弱著佐權或多重授權，須確認使用方式（未修改、以獨立函式庫或原始碼檔形式使用），並補列於 `docker/THIRD_PARTY_NOTICES.header.txt` 之「需要特別說明的授權」（現有 fpdf2、Noto Sans TC 字型、libgfortran 等項目可為範例）及交付之檢測報告；GPL、AGPL、專有或授權不明者不直接納入，須先評估與本專案 MIT 釋出之相容性並經維護者同意。 | 人工。發版流程之 Trivy 掃描僅含弱點與機敏資訊（`--scanners vuln,secret`），不檢查授權類型 | 合併請求審查紀錄；`docker/THIRD_PARTY_NOTICES.header.txt` 之異動 |
| 3. 重產 SBOM 與授權文件 | 前端：安裝相依套件後執行 `npm run sbom`（`scripts/gen-sbom.mjs`，以 `@cyclonedx/cyclonedx-npm` 讀取 `node_modules`，僅列正式執行相依），重產 `sbom/frontend-sbom.cdx.json`、`sbom/frontend-sbom.md`、`sbom/FRONTEND_THIRD_PARTY_LICENSES.md` 與 `sbom/3.2_附件一_開源元件授權全文_前端.txt`；套件未附授權檔者，改採 `sbom/license-fallbacks/` 下取自上游原始碼庫之授權文字。後端：於 `backend/` 執行 `uv export --locked --format cyclonedx1.5 --no-default-groups -o ../sbom/backend-sbom.cdx.json`（僅含執行期相依，範圍同映像檔安裝內容），重產 `sbom/backend-sbom.cdx.json`；映像檔建置時，`docker/Dockerfile` 以 pip-licenses 由 `uv sync --locked` 實際安裝之套件重產 `THIRD_PARTY_NOTICES.txt`；發版流程另以 Trivy 對映像檔重產 `image-sbom.cdx.json`（含後端 Python 套件與作業系統層套件）。 | 前端與後端 SBOM（`sbom/` 下之 `*-sbom.cdx.json`）均為人工執行指令，且 Dependabot 之更新合併請求不會自動重產上述檔案，須另行提交；後端授權聲明與映像檔 SBOM 由建置與發版流程自動產生 | 前後端 SBOM 與前端授權清單、授權全文隨原始碼入庫於 `sbom/`，其中前端授權清單、授權全文與 `frontend-sbom.cdx.json` 由 `docker/Dockerfile` 複製至映像檔 `/licenses`（`backend-sbom.cdx.json` 不入映像檔）。`THIRD_PARTY_NOTICES.txt` 與 `image-sbom.cdx.json` 不入庫，隨發版交付包與 GitHub Release 附件提供 |
| 4. 弱點與完整性檢查 | 發版時以 Trivy 掃描映像檔（`--severity HIGH,CRITICAL --ignore-unfixed --scanners vuln,secret`）：已有修補版之高風險或嚴重弱點，掃描失敗即中止發版；尚無修補版者不擋發版，列為風險接受並載明於檢測報告。掃描與冒煙測試（`docker/smoke_test.sh`）通過後，始推送映像檔至 GHCR（僅 `v*` 標籤發版）；隨後以 cosign 無金鑰簽章映像檔 digest 與 `SHA256SUMS.txt`（`SHA256SUMS.txt.sigstore.json`）。 | 自動（以 `v*` 標籤觸發 `docker-image.yml`；手動執行僅建置、掃描與打包，不推送、不簽章） | 發版流程紀錄；Release 附件之 `SHA256SUMS.txt`、`SHA256SUMS.txt.sigstore.json` 與 `image-sbom.cdx.json`；Sigstore 公開透明日誌 |
| 5. 文件同步 | 以 SBOM 為準更新檢測報告之元件數與授權概況、需特別說明之元件及前後端清單（前端元件數以 `sbom/frontend-sbom.md` 所載為準）；並比對前一版之差異（新增、移除、授權變更）。檢測報告為儲存庫以外之交付文件。 | 人工 | 新版檢測報告；版本差異說明 |

## 注意事項

- 後端相依之版本鎖定於 `backend/uv.lock`；映像檔建置（`docker/Dockerfile`）與 CI 均以 `uv sync --locked` 依該檔安裝，`pyproject.toml` 與 `uv.lock` 不一致時即失敗。
- `backend/requirements.txt` 係由 `uv export --all-groups --format requirements-txt -o requirements.txt`（於 `backend/` 執行）產生，供不使用 uv 之開發者以 pip 安裝；映像檔建置與測試均不讀取該檔，但 CI 的 backend-tests 會重新匯出並比對，與 `uv.lock` 不一致即失敗。後端相依異動後，須重新執行該指令並一併提交，否則以 pip 安裝者取得之版本將與映像檔不同。
- 發版後再新增或更新相依套件，須重新執行上述步驟並隨新版本重新發行 SBOM，不得沿用前一版清單。
