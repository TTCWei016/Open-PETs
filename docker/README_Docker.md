# Open-PETs 安裝說明（離線交付包／Docker）

Open-PETs 是資料去識別化工具（K-匿名化與差分隱私）。前端網頁與後端服務在**同一個映像檔 `open-pets-app`、同一個容器、同一個埠（8080）**，無須另外安裝 nginx、Python 或 Node.js。所有運算都在主機上進行，資料不會傳到其他地方。

完整圖文教學（含畫面說明與疑難排解）在網站：**https://ttcwei016.github.io/Open-PETs/docs/quickstart/**

## 一、快速安裝（使用附帶的安裝工具）

資料夾裡的 `open-pets.ps1`（Windows）與 `open-pets.sh`（Linux）以問答方式安裝與切換模式，無須自行修改設定檔。

**準備：** 已安裝 Docker Desktop（Windows）或 Docker Engine（Linux），並且開著（Windows 左下角顯示綠色 Engine running）。

**Windows：** 在這個資料夾開啟 PowerShell（資料夾空白處按住 Shift＋右鍵 →「在此處開啟 PowerShell 視窗」），執行：

```powershell
.\open-pets.ps1 setup
```

出現「已停用指令碼執行」時，改成：`powershell -ExecutionPolicy Bypass -File .\open-pets.ps1 setup`（只對這一次有效）。

**Linux：** `./open-pets.sh setup`（第一次先 `chmod +x open-pets.sh`）。

工具會詢問使用模式與是否建立管理員（建立後將接著詢問是否建立一般使用者；資料處理應使用 User 帳號，單人使用時亦可由管理員於畫面右上角選擇「切換為 User 作業」），**請依畫面提示回答**。之後常用指令：之後常用指令：

| 我想要 | 指令（Linux 把 `.\open-pets.ps1` 換成 `./open-pets.sh`） |
|---|---|
| 切換模式（資料不會不見） | `.\open-pets.ps1 mode local`、`mode lan` |
| 看目前模式、狀態與網址 | `.\open-pets.ps1 status` |
| 停止／重新啟動 | `.\open-pets.ps1 stop`、`.\open-pets.ps1 start` |
| 建立管理員／忘記管理員密碼 | `.\open-pets.ps1 create-admin`、`.\open-pets.ps1 reset-password` |
| 備份 | `.\open-pets.ps1 backup` |
| 更新到新版 | `.\open-pets.ps1 update 新版本號` |
| 產生憑證與使用者說明檔（內網） | `.\open-pets.ps1 export-ca` |
| 看日誌、看全部指令 | `.\open-pets.ps1 logs`、`.\open-pets.ps1 help` |

工具只寫同資料夾的 `.env`、需要時下載缺少的設定檔、呼叫 `docker compose`，**不會修改系統設定**。

## 二、兩種模式

同一個映像檔，用環境變數 `OPEN_PETS_MODE` 選模式，預設是本機。**不確定就先選本機**，之後一行指令就能切換。

| | 本機（預設） | 內網 |
|---|---|---|
| `OPEN_PETS_MODE` | `local`（舊值 `offline` 仍接受，視為 `local`） | `lan` |
| 誰用 | 只有這台電腦 | 同一個內網的多台電腦 |
| 網址 | `http://localhost:8080` | `https://內網IP或主機名稱` |
| HTTPS | 不需要 | 內建 Caddy HTTPS（私有 CA，使用者電腦要信任根憑證） |
| 必填設定 | 無 | `.env` 的 `OPEN_PETS_ALLOWED_HOSTS=內網IP,主機名稱` |
| 啟動指令（不使用安裝工具時） | `docker compose up -d` | `docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d` |
| 「系統維運日誌」分頁 | 隱藏 | 顯示（管理員） |

- 兩種模式的資料、帳號、稽核紀錄與金鑰格式相同，可直接切換，資料磁碟區不變。
- `OPEN_PETS_MODE` 填了 `local`、`offline`、`lan` 以外的值，容器會在啟動時報錯並結束，不會悄悄退回預設。
- `OPEN_PETS_MODE` 設成 `online` 會拒絕啟動，並提示改用 `lan` 或 `local`。以 `online` 設定安裝的資料夾，執行 `.\open-pets.ps1 mode lan -Hosts 內網IP`（或 `mode local`）即可，資料不會遺失；若不使用內網 HTTPS 又需提供其他電腦使用，須於前端自行架設反向代理，並自行承擔對外開放的資安責任（本專案不提供範例與支援）。
- 內網沒設 `OPEN_PETS_ALLOWED_HOSTS` 時，`docker compose` 會直接報錯，不會啟動。

### 內網模式要注意

- `OPEN_PETS_ALLOWED_HOSTS` 要列出使用者會輸入的**每個**網址（逗號分隔、不加空格）。清單裡的**第一個 IP** 是沒送主機名稱的連線所用的預設憑證。
- 主機防火牆要開 443（`OPEN_PETS_HTTPS_PORT` 可改）。工具會印出要執行的指令。
- **每台使用者電腦要信任根憑證**：在主機執行 `.\open-pets.ps1 export-ca`，將 `open-pets-ca.crt` 與 `open-pets-user-guide.txt` 提供給使用者依說明執行。
- **使用者的網址必須使用 `https://`**。僅輸入 IP 會走 `http://`，頁面將持續載入，最後顯示「回應時間過長」。
- **更換網路、IP 變動時**：執行 `.\open-pets.ps1 mode lan -Hosts 新IP,舊IP`。根憑證不變，使用者無須重新信任。
- 根憑證的私鑰在 `caddy-data` 磁碟區，請當作機密並一起備份。
- 離線環境要先帶 Caddy 映像檔。`docker-compose.lan.yml` 以摘要值指定版本，而同一標籤可能被重新發布，所以要用摘要值下載，不能只用 `caddy:2.11.9`：在有網路的電腦執行 `docker pull caddy:2.11.9@sha256:0c2243efcf437ab7f7a978f1027fcf0d4f9be8a75df27b1b3fbc5dbe0ffa8cf0`、`docker tag caddy:2.11.9@sha256:0c2243efcf437ab7f7a978f1027fcf0d4f9be8a75df27b1b3fbc5dbe0ffa8cf0 caddy:2.11.9`、`docker save -o caddy-2.11.9.tar caddy:2.11.9`，到主機 `docker load -i caddy-2.11.9.tar`。

## 三、手動安裝（不使用安裝工具）

### 離線：用交付包

1. **核對完整性**：`SHA256SUMS.txt` 的檢查碼要與另一條管道取得的一致。
   - PowerShell：`Get-FileHash .\open-pets-app_<版本>.tar.gz -Algorithm SHA256`
   - Linux：`sha256sum -c SHA256SUMS.txt`
2. **匯入映像檔**：`docker load -i open-pets-app_<版本>.tar.gz`（無須先解壓縮）
3. **設定版本**：把 `env.example` 複製成 `.env`（內容是 `OPEN_PETS_VERSION=<版本>`）。
4. **啟動**：`docker compose up -d`
5. **建立第一個管理員**（互動輸入，密碼不會留在指令歷史）：
   ```
   docker exec -it open-pets python /opt/openpets/openpets_server.py create-admin
   ```
6. 瀏覽器開 http://localhost:8080 ，用剛建立的帳號登入。

### 有網路：從 GHCR 取得

在 `.env` 寫兩行：`OPEN_PETS_IMAGE=ghcr.io/ttcwei016/open-pets-app` 與 `OPEN_PETS_VERSION=<版本>`，然後 `docker compose pull`、`docker compose up -d`。套件若是私有的，先 `docker login ghcr.io -u <GitHub 帳號>`（需要 GitHub 的 `read:packages` 權限）。版本一律指定明確版號，**不使用 `latest`**。

### 原始碼

`open-pets-source_<版本>.zip` 含全部原始碼（前端與 `backend/`），重新建置與替換第三方元件見 `REBUILD.md`。

三種管道拿到的是同一個版本。要確認映像檔對應的原始碼 commit：
`docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' open-pets-app:<版本>`

## 四、驗證映像檔來源

映像檔由本專案的 GitHub Actions 建置並用 cosign 簽署。**無須安裝 cosign，以 Docker 執行**（須能連網；`<digest>` 見該版 Release 說明）：

```powershell
docker run --rm gcr.io/projectsigstore/cosign:latest verify "ghcr.io/ttcwei016/open-pets-app@sha256:<digest>" --certificate-identity-regexp '^https://github.com/TTCWei016/Open-PETs/\.github/workflows/docker-image\.yml@refs/tags/v' --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

看到 `The following checks were performed on each of these signatures` 就通過；出現 `no matching signatures` 就**不要使用**該映像檔。

交付包內若有 `SHA256SUMS.txt.sigstore.json`，可在放有這兩個檔的資料夾驗證檢查碼清單沒被換掉：

```powershell
docker run --rm -v "${PWD}:/w" -w /w gcr.io/projectsigstore/cosign:latest verify-blob --bundle SHA256SUMS.txt.sigstore.json --certificate-identity-regexp '^https://github.com/TTCWei016/Open-PETs/\.github/workflows/docker-image\.yml@refs/tags/v' --certificate-oidc-issuer https://token.actions.githubusercontent.com SHA256SUMS.txt
```

完全隔離的環境無法驗證簽章，以 `SHA256SUMS.txt`（另一條管道取得）為準。

## 五、升級與退回

資料與金鑰都在 `open-pets-data` 磁碟區，換映像檔不會遺失。**最簡單：** `.\open-pets.ps1 update 新版本號`（更新前自動備份）。

手動：把 `.env` 的 `OPEN_PETS_VERSION` 改成新的版本號；離線要先 `docker load -i` 新的 tar.gz，有網路則 `docker compose pull`；然後 `docker compose up -d`。**退回**：把版本號改回先前的再 `docker compose up -d`。

## 六、備份與還原

**最簡單：** `.\open-pets.ps1 backup`（備份檔在資料夾的 `backups`）。

要備份的是 `open-pets-data` 磁碟區。**金鑰與稽核紀錄是一組的，要一起備份、當作機密保管**：`OPEN_PETS_DEFAULT_SALT` 遺失或變更，之後的雜湊結果就對不上以前的資料；`OPEN_PETS_SYSTEM_MASTER_KEY` 變更，舊稽核紀錄無法驗證。內網模式另外要備份 `caddy-data`。

手動備份與還原（用映像檔本身的 `tar`，離線環境也能用；磁碟區名稱以 `docker volume ls` 為準）：

```
# 備份（先停服務，避免寫到一半）
docker compose stop
docker run --rm --user root --entrypoint tar -v open-pets_open-pets-data:/data -v "${PWD}:/backup" open-pets-app:<版本> czf /backup/open-pets-data.tgz -C /data .
docker compose start

# 還原到新的磁碟區（先 docker compose down）
docker volume create open-pets_open-pets-data
docker run --rm --user root --entrypoint sh -v open-pets_open-pets-data:/data -v "${PWD}:/backup" open-pets-app:<版本> -c "tar xzf /backup/open-pets-data.tgz -C /data && chown -R 10001:10001 /data"
docker compose up -d
```

還原後執行 `docker exec open-pets python /opt/openpets/openpets_server.py verify-log`，確認稽核紀錄驗證通過。

## 七、金鑰

預設第一次啟動會自動產生三把金鑰，存在 `/data/.secrets.env`（權限 600）。要把金鑰與資料分開保管，在 `.env` 填 `OPEN_PETS_DEFAULT_SALT`、`OPEN_PETS_SYSTEM_MASTER_KEY`、`OPEN_PETS_JWT_SECRET`（各 64 字元隨機字串，環境變數優先）。產生方式：

```
docker run --rm open-pets-app:<版本> python -c "import secrets; print(secrets.token_hex(32))"
```

## 八、維護指令

```
docker exec -it open-pets python /opt/openpets/openpets_server.py reset-password   # 忘記密碼
docker exec -it open-pets python /opt/openpets/openpets_server.py verify-log ...   # 驗證稽核紀錄簽章
docker exec -it open-pets python /opt/openpets/openpets_server.py --help-cli       # 後端 CLI 說明
docker logs open-pets                                                              # 服務日誌
```

容器名稱以 `docker ps` 為準。API 互動文件：http://localhost:8080/docs

## 九、安全設定

| 項目 | 設定 |
|---|---|
| 對外埠 | 預設只綁 `127.0.0.1`。要讓其他電腦連入，用內網模式（內建 HTTPS）；不要直接以明文 HTTP 開放 |
| 允許的網址 | `OPEN_PETS_ALLOWED_HOSTS`（防 DNS rebinding） |
| 容器身分 | 非 root（uid 10001）；根檔案系統唯讀；`cap_drop: ALL`；`no-new-privileges` |
| 可寫位置 | 只有 `/data`（含上傳暫存 `/data/tmp`） |
| 映像檔內容 | 不含 node、uv、建置工具、開發機的帳號資料庫或稽核紀錄 |

## 十、疑難排解

| 現象 | 處理方式 |
|---|---|
| 網頁打不開 | `.\open-pets.ps1 status` 看網址與狀態；`docker ps` 的 STATUS 應為 `healthy`；`docker logs open-pets` 看錯誤 |
| 「已停用指令碼執行」 | `powershell -ExecutionPolicy Bypass -File .\open-pets.ps1 指令` |
| 登入頁沒有帳號可用 | 還沒建立管理員：`.\open-pets.ps1 create-admin` |
| `port is already allocated` | 8080 被占用。在 `.env` 加 `OPEN_PETS_PORT=8081`（任一空的埠）再 `docker compose up -d`，網址改用該埠 |
| 內網頁面持續載入、`ERR_CONNECTION_TIMED_OUT` | 網址須輸入完整的 `https://IP`；再檢查防火牆 443、同一個網路（手機熱點常隔離裝置） |
| 內網「您的連線不是私人連線」 | 使用者尚未信任根憑證，依 `open-pets-user-guide.txt` 執行 |
| 上傳大檔失敗（413、`ERR_PAYLOAD_TOO_LARGE`） | 預設上限 1024 MB（`OPEN_PETS_MAX_UPLOAD_MB`）。資料經「資料預先處理」（例如雜湊）後會比原始檔更大（500 萬列約 0.64 → 1.06 GiB），原始檔未超過上限仍可能在 Step4 被擋下。請在 `.env` 同時設定 `OPEN_PETS_MAX_UPLOAD_MB=2048` 與 `OPEN_PETS_ASYNC_MEMORY_MB=4096`（暫存記憶體額度；逐步處理時只調上傳上限多半足夠，但 CAP 等須同時暫存原始與去識別化兩份資料的步驟，預設 2048 MB 會出現「伺服器暫存空間不足」。2.1.1 及更早之 `docker-compose.yml` 未傳入此變數，須改於 `environment` 區段加入 `OPEN_PETS_ASYNC_MEMORY_MB: 4096`；2.1.2 起寫在 `.env` 即生效），再執行 `docker compose up -d`；500 萬列規模建議 Docker 可用記憶體至少 12 GB。前端的 1024 MB 只限制 Step1 選取的原始檔，不影響處理後的資料；原始檔本身超過 1024 MB 時須重新建置前端 |
| 數百萬列資料在 Step4（尤其三攻擊）顯示「後端回應逾時」 | 先看 Docker 可用記憶體：`docker info --format "{{.MemTotal}}"`。500 萬列（約 650 MB）建議 Docker 可用記憶體至少 8 GB（實測：整套後端步驟在 8 GiB 記憶體上限下皆可完成，記憶體峰值最高約 6.8 GiB，餘裕有限，建議 10 GB 以上，詳見 `scenarios/README.md`）；Docker Desktop（WSL2）預設只拿主機一半，記憶體不足會大量換頁、慢數倍。調高方式：建立 `%USERPROFILE%\.wslconfig`（例如 `[wsl2]` 下 `memory=12GB`、`swap=16GB`），執行 `wsl --shutdown` 後重開 Docker Desktop。前端逾時會隨資料量放大（每 MB 3 秒，至少 15 分鐘、至多 2 小時），建置前端時可用 `VITE_API_TIMEOUT_MINUTES` 直接指定（內網模式 Caddy 的 `response_header_timeout` 已設為 2 小時，與前端上限一致；舊版兩容器 Demo 的 nginx 也需有 `proxy_read_timeout`，否則預設 60 秒就回 504）。數百萬列建議改用命令列（見 `scenarios/README.md`），沒有逾時上限。**經 cloudflared 等公開通道連線時，單一請求「等後端回應」超過約 100 秒就會被中斷（Cloudflare 524，畫面顯示「後端處理時間過長，連線已中斷」）；上傳與下載的傳輸時間不算。網頁介面在後端支援時（`GET /api/v1/settings` 的 `async_jobs`）已改用非同步任務，每個請求都很短，100 萬筆差分隱私經通道實測可完成（耗時主要取決於網路上行頻寬）；舊版後端或同步呼叫（直接打 API）仍會遇到 100 秒限制。**任務暫存只放記憶體：容器重啟或記憶體不足被結束時，進行中的運算會中斷，畫面提示重新計算。500 萬筆經通道已實測可完成（K-匿名、差分隱私各約 50～55 分鐘，主要花在上傳下載；網路中斷在 5 分鐘內會自動重試），但仍建議本機直接連線（`127.0.0.1`／內網網址）。相關環境變數見 `backend/.env.example` 的 `OPEN_PETS_ASYNC_*` |

## 十一、授權與原始碼

- 本軟體（前端與後端程式碼）為 MIT 授權，全文見 `LICENSE`。
- 映像檔含開源第三方元件，授權與取得原始碼的方式見 `THIRD_PARTY_NOTICES.txt`（Python 套件）與 `FRONTEND_THIRD_PARTY_LICENSES.md`、`FRONTEND_LICENSES_FULLTEXT.txt`（前端套件清單與授權全文）。同樣的檔案也在映像檔內：`docker exec open-pets ls /licenses`。
- fpdf2（LGPL-3.0）以原始碼檔形式存在映像檔內，未經修改。要替換此元件或自行重新建置，請依 `REBUILD.md`；全部原始碼在 `open-pets-source_<版本>.zip`。
- `image-sbom.cdx.json` 是映像檔的軟體物料清單（CycloneDX，由 Trivy 產製），可匯入弱點管理工具，內容為作業系統套件與 Python 套件；映像檔內附的 `frontend-sbom.cdx.json` 也會被 Trivy 一併讀入，所以另含前端 npm 套件。前端 npm 套件的完整物料清單與授權全文以 `frontend-sbom.cdx.json` 為準；內網模式用的 Caddy 是另外的映像檔，不在這兩份裡。
