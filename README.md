# Open-PETs（隱私強化工具包）

**Open-PETs 是一套資料去識別化工具。** 以 K-匿名化與差分隱私保護資料，處理後模擬再識別攻擊並評估風險，產出可交付的資料與檢測報告。

安裝在一台電腦或主機上，以瀏覽器操作。**所有運算都在該主機進行，資料不會外傳。**

> 映像檔版本：**`2.1.3`**（[Releases](https://github.com/TTCWei016/Open-PETs/releases)）　📖 **[完整手冊](https://ttcwei016.github.io/Open-PETs/)**

**目錄：** [功能](#功能) ・ [安裝](#安裝windows) ・ [使用模式](#使用模式) ・ [日常指令](#日常指令) ・ [常見問題](#常見問題) ・ [文件索引](#文件索引) ・ [取得方式與驗證](#取得方式與驗證) ・ [開發者](#給資訊人員與開發者) ・ [授權](#授權)

---

## 功能

依處理流程分為六類。每類的操作方式見表中「文件」欄。

### 1. 資料前處理

| 功能 | 說明 | 文件 |
|---|---|---|
| 欄位清理 | 去空白、型態轉換、刪除欄位、缺值處理、數值與字串處理 | [前端 Step 2](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| 遮蔽與假名化 | 欄位遮蔽、雜湊（可預覽結果）；鹽值由部署者於 `.env` 設定，不經 API 與 CLI 傳入 | [後端說明 §2.1](backend/README.md) |
| 多種資料格式 | 輸入輸出：CSV、Excel（.xlsx）、JSON、JSONL；輸入另支援 SQLite | [命令列](https://ttcwei016.github.io/Open-PETs/docs/cli/) |

### 2. 去識別化

| 功能 | 說明 | 文件 |
|---|---|---|
| K-匿名化 | 泛化、遮蔽、抑制；含 l-多樣性與 t-相近性達標檢測 | [前端 Step 2–4](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| 差分隱私 | 數值、類別、時間欄位加噪；逐欄選擇是否加噪，隱私預算（ε）自動分配並累計 | [前端：差分隱私模式](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| 保護強度選擇 | 依風險檢測結果調整 K 值或 ε，並提供進階參數 | [前端 Step 3](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |

### 3. 風險評估

| 功能 | 說明 | 文件 |
|---|---|---|
| 三種再識別攻擊模擬 | 識別個人、與其他資料集連結、推知敏感資料；扣除隨機猜測基線後，超額風險須低於 9% 方為通過 | [前端 Step 4](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| CAP 前後對比 | 比較原始資料與已去識別資料的風險差異 | [API](https://ttcwei016.github.io/Open-PETs/docs/api/)、[命令列](https://ttcwei016.github.io/Open-PETs/docs/cli/) |

### 4. 報告與交付

| 功能 | 說明 | 文件 |
|---|---|---|
| PDF 檢測報告 | 由風險評估結果產生可交付的 PDF | [前端：處理紀錄與交付](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| 處理紀錄 | 保存每次處理，附簽章可事後驗證 | [API](https://ttcwei016.github.io/Open-PETs/docs/api/) |

### 5. 帳號與稽核

| 功能 | 說明 | 文件 |
|---|---|---|
| 角色與權限 | 管理員（Admin）與一般使用者（User）；不開放自行註冊 | [前端：帳號管理](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| 登入保護 | 失敗鎖定、閒置登出、密碼規則、首次登入強制變更密碼 | [需求文件](docs/requirements/force-password-change.md) |
| 稽核紀錄 | 鏈式防篡改，可用 `verify-log` 檢查 | [命令列](https://ttcwei016.github.io/Open-PETs/docs/cli/) |

### 6. 操作介面與大檔處理

| 功能 | 說明 | 文件 |
|---|---|---|
| 網頁介面 | 四步驟引導操作；介面支援主題、語系、字體大小偏好 | [前端操作說明](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| 命令列（CLI） | 9 個指令，處理功能與 API 對等，適合批次作業與帳號維護 | [命令列](https://ttcwei016.github.io/Open-PETs/docs/cli/) |
| REST API | 供系統整合；含非同步任務與分塊上傳，可處理大型資料集 | [API](https://ttcwei016.github.io/Open-PETs/docs/api/) |

---

## 安裝（Windows）

1. **安裝 Docker Desktop** 並開啟，等左下角顯示 **Engine running**：[https://www.docker.com/products/docker-desktop/](https://www.docker.com/products/docker-desktop/)（授權請洽貴單位資訊人員）
2. **下載安裝工具**（PowerShell，`C:\open-pets-app` 可改成任何有寫入權限的資料夾，後續指令請一併替換）：

   ```powershell
   New-Item -ItemType Directory -Force C:\open-pets-app | Out-Null
   cd C:\open-pets-app
   $v = '2.1.3'
   Invoke-WebRequest -UseBasicParsing "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/open-pets.ps1" -OutFile open-pets.ps1
   Unblock-File .\open-pets.ps1
   ```

3. **安裝**，照畫面回答問題（首次需下載映像檔，約數分鐘）：

   ```powershell
   .\open-pets.ps1 setup
   ```

完成後以 Chrome 或 Edge 開啟 **`http://localhost:8080`**，用剛建立的管理員帳號登入。

- **「已停用指令碼執行」：** 改用 `powershell -ExecutionPolicy Bypass -File .\open-pets.ps1 setup`（僅該次有效）。
- **無網路：** 使用離線安裝包（見[取得方式與驗證](#取得方式與驗證)）。
- **Linux：** 下載 `open-pets.sh`，指令中的 `.\open-pets.ps1` 改為 `./open-pets.sh`。

## 使用模式

| | 本機（預設） | 內網 |
|---|---|---|
| 適用 | 僅安裝者本人 | 同一內網的多位使用者 |
| 網址 | `http://localhost:8080` | `https://主機IP` |
| 切換 | `.\open-pets.ps1 mode local` | `.\open-pets.ps1 mode lan` |

不確定就選「本機」；切換時帳號與資料保留。`2.0.0` 已移除「線上」模式，舊安裝資料夾請改執行 `mode lan -Hosts 內網IP` 或 `mode local`。

**內網部署：** `setup` 時模式選 `2` → 依工具提示以系統管理員開放防火牆 → `.\open-pets.ps1 export-ca` 將 `open-pets-ca.crt` 與 `open-pets-user-guide.txt` 提供給使用者 → 使用者信任憑證一次後，開啟 `https://主機IP`。

> ⚠️ 網址必須是 `https://`，僅輸入 IP 會走 `http://`，頁面持續載入後顯示 `ERR_CONNECTION_TIMED_OUT`。IP 變動時執行 `mode lan -Hosts 新IP,舊IP`，使用者無須重新信任。

## 日常指令

| 目的 | 指令（`.\open-pets.ps1 …`） |
|---|---|
| 狀態與網址 | `status` |
| 停止／啟動（資料保留） | `stop`、`start` |
| 建立管理員／重設密碼 | `create-admin`、`reset-password` |
| 備份（含金鑰，請保密） | `backup` |
| 更新（自動先備份） | `update 新版本號` |
| 查看紀錄 | `logs` |
| 全部指令 | `help` |

一般使用者由管理員於「系統設定 → 帳號與權限管理」建立，不開放自行註冊。

## 常見問題

| 現象 | 處理 |
|---|---|
| 「Docker 沒有在執行」 | 開啟 Docker Desktop，等 Engine running 後重跑 |
| 網址打不開 | `status` 查看正確網址（8080 被占用時會自動改埠） |
| 登入頁沒有帳號 | `create-admin` |
| 登入失敗被鎖住 | 等 15 分鐘，或請管理員重設密碼 |
| 登入後出現「請先變更密碼」 | 管理員建立或重設密碼後，首次登入須先變更；輸入管理員提供的密碼並設定新密碼即可（v2.0.1 之後） |
| 內網：「連線不是私人連線」 | 該電腦尚未信任憑證，依 `open-pets-user-guide.txt` 處理 |
| 內網：頁面持續載入 | 確認為 `https://`、防火牆已開放、與主機在同一網路（手機熱點常隔離裝置） |

更多見[常見問題](https://ttcwei016.github.io/Open-PETs/docs/faq/)。

---

## 文件索引

依讀者分類。線上手冊為主要入口，倉庫內文件供資訊人員、開發者與審查使用。

### 使用者

| 主題 | 文件 |
|---|---|
| 安裝並首次使用 | [新手快速上手](https://ttcwei016.github.io/Open-PETs/docs/quickstart/) |
| 登入後的去識別化操作、帳號管理 | [前端操作說明](https://ttcwei016.github.io/Open-PETs/docs/frontend/) |
| 無法連線、登入失敗、上傳失敗 | [常見問題](https://ttcwei016.github.io/Open-PETs/docs/faq/) |

### 資訊人員（部署與維運）

| 主題 | 文件 |
|---|---|
| 手動安裝、更新、備份、驗證、授權 | [安裝教學（完整參考）](https://ttcwei016.github.io/Open-PETs/docs/deploy/) |
| 離線交付包與 Docker 安裝 | [`docker/README_Docker.md`](docker/README_Docker.md) |
| 自行建置映像檔 | [`docker/REBUILD.md`](docker/REBUILD.md) |
| 批次作業、帳號維護 | [命令列使用說明](https://ttcwei016.github.io/Open-PETs/docs/cli/) |
| 通報資安問題 | [`SECURITY.md`](SECURITY.md) |

### 系統整合與開發

| 主題 | 文件 |
|---|---|
| REST API 端點與呼叫範例 | [API 使用說明](https://ttcwei016.github.io/Open-PETs/docs/api/) |
| 後端架構、引擎、環境建置 | [`backend/README.md`](backend/README.md) |
| 功能需求規格（首次登入強制變更密碼） | [`docs/requirements/force-password-change.md`](docs/requirements/force-password-change.md) |
| 第三方授權與 SBOM 更新流程 | [`sbom/LICENSE_SBOM_PROCESS.md`](sbom/LICENSE_SBOM_PROCESS.md) |

### 測試與驗證

| 主題 | 文件 |
|---|---|
| 逐項功能手動測試（附可複製的範例） | [`backend/docs/manual_test/README.md`](backend/docs/manual_test/README.md) |
| 三種實務情境測試（醫療、金融、交通，各 500 萬筆） | [`backend/scenarios/README.md`](backend/scenarios/README.md) |
| 功能驗證結果與佐證 | [`docs/功能驗證結果與佐證附錄.md`](docs/功能驗證結果與佐證附錄.md) |

---

## 取得方式與驗證

三種管道為**同一版本**（版本號不含 `v`，不提供 `latest`，須指定明確版本）：

- **容器映像檔：** `ghcr.io/ttcwei016/open-pets-app:<版本>`，安裝工具自動下載。
- **離線安裝：** [Releases](https://github.com/TTCWei016/Open-PETs/releases) 的 `open-pets-app_<版本>.tar.gz`，`docker load -i` 匯入。
- **原始碼：** Releases 的 `open-pets-source_<版本>.zip` 或本 repo，建置方式見 [`docker/REBUILD.md`](docker/REBUILD.md)。

**驗證：**
- 離線包比對 `SHA256SUMS.txt`（`sha256sum -c`，或 Windows `Get-FileHash 檔名 -Algorithm SHA256`）。
- 映像檔以 cosign 驗證簽章，指令與說明見[手冊：驗證映像檔來源](https://ttcwei016.github.io/Open-PETs/docs/deploy/#12-驗證映像檔來源)；出現 `no matching signatures` 即不要使用。

## 給資訊人員與開發者

- **架構：** 前端（React＋TypeScript＋Vite）與後端（FastAPI，`backend/`）同一容器、同一埠（8080）；模式由 `OPEN_PETS_MODE`（`local`／`lan`）決定；容器預設非 root、唯讀根檔案系統、只綁 `127.0.0.1`。後端分為引擎（前處理、K-匿名化、差分隱私、風險）、HTTP 介面、命令列、共用基礎與資料治理五層，詳見 [`backend/README.md`](backend/README.md)。
- **本機開發：**

  ```bash
  npm ci && npm run dev    # 前端相依套件與開發伺服器
  npm test                 # 前端測試（vitest）
  npm run build            # 型別檢查並打包
  cd backend && uv sync --locked --group test && uv run pytest -q   # 後端測試
  ```

- **CI／發佈：** `.github/workflows/` 的 `ci.yml`（測試）、`docker-image.yml`（推 `v*` 標籤時建置、掃描、簽章、產生離線包與 Release）、`pages.yml`（手冊網站，原始檔在 `doc_site/`）。

## 授權

MIT 授權（[`LICENSE`](LICENSE)、`backend/LICENSE`）。第三方授權與 SBOM 見映像檔內 `/licenses` 及 Release 附件（`THIRD_PARTY_NOTICES.txt`、`FRONTEND_THIRD_PARTY_LICENSES.md`、`FRONTEND_LICENSES_FULLTEXT.txt`、`image-sbom.cdx.json`、`frontend-sbom.cdx.json`）；新增或更新第三方元件的檢核與 SBOM 更新步驟見 [`sbom/LICENSE_SBOM_PROCESS.md`](sbom/LICENSE_SBOM_PROCESS.md)。資安通報見 [`SECURITY.md`](SECURITY.md)。
