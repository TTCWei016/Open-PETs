---
title: 安裝教學（完整參考）
weight: 3
---

適用版本：Open-PETs **2.1.3**（前端與後端在同一個 Docker 映像檔）｜環境：Windows 10／11＋Docker Desktop，附 Linux 指令

{{< callout type="info" >}}
**首次安裝或不熟悉指令操作者，請參閱[新手快速上手](../quickstart/)。** 該頁以問答式安裝工具（`open-pets.ps1`／`open-pets.sh`）完成安裝與模式切換。本頁為供資訊人員使用的**完整參考**：手動做法、進階設定、更新、備份、驗證與授權。
{{< /callout >}}

{{< callout type="warning" >}}
**安裝時須指定映像檔編號，現行編號為 `2.1.3`。** 系統不提供 `latest`，編號須與實際存在的版本一致。可用編號以 [GitHub Releases](https://github.com/TTCWei016/Open-PETs/releases) 所列為準。
{{< /callout >}}

### 版本編號之填寫方式

文中的 `<版本>` 須替換為**實際存在的版本號**：請至 [Releases 頁](https://github.com/TTCWei016/Open-PETs/releases)查閱欲安裝的版本。

| Releases 頁上的欄位 | 應填入的版本號 |
| --- | --- |
| 標題 `Open-PETs 2.1.3`（標籤 `v2.1.3`） | `2.1.3`（**不含開頭的 v**） |

- 每次安裝或更新均須指定明確的版本號，系統不提供 `latest`。
- 離線交付包的檔名也帶同一個版本，例如 `open-pets-app_2.1.3.tar.gz`。

## 1. 架構

```text
使用者瀏覽器
    │  http://<主機>:8080（內網模式由 Caddy 提供 https）
    ▼
┌──────────────────────────────────────┐
│ 容器 open-pets                        │  埠 8080
│  ・網頁畫面（前端）                    │
│  ・去識別化運算、帳號、稽核（後端）      │
└───────────────┬──────────────────────┘
                ▼
   Docker 磁碟區 open-pets-data
   帳號資料庫、處理紀錄、稽核紀錄、自動產生的金鑰
```

- 前端與後端在**同一個容器、同一個埠（8080）**，不需要另外裝 nginx、Python 或 Node.js。
- 容器預設只綁本機（`127.0.0.1`）。要讓同一個內網的其他電腦連入，見[第 9 節](#9-開放給其他電腦內網)。
- 首次啟動時自動產生雜湊鹽值與簽章金鑰，存放於磁碟區之 `/data/.secrets.env`，**無須自行準備金鑰**。

## 2. 選擇取得方式

| | 方式一：容器映像檔（GHCR） | 方式二：離線安裝 | 方式三：原始碼 |
| --- | --- | --- | --- |
| 適用 | 主機能上網 | 無網路或內網環境 | 想檢視、重新建置，或替換 fpdf2 等第三方元件 |
| 取得 | `ghcr.io/ttcwei016/open-pets-app:<版本>` | 交付包的 `open-pets-app_<版本>.tar.gz` | 交付包的 `open-pets-source_<版本>.zip`，或 GitHub repo |
| 驗證 | 映像檔 digest、cosign 簽章 | `SHA256SUMS.txt` | 壓縮檔註解內的 commit |
| 更新 | `docker compose pull` | 換新的 tar.gz，`docker load` | 重新建置 |
| 章節 | [第 4 節](#4-方式一容器映像檔ghcr) | [第 5 節](#5-方式二離線安裝) | [第 6 節](#6-方式三原始碼) |

三種方式取得者為同一版本。查映像檔對應哪個原始碼 commit：

```powershell
docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' open-pets-app:<版本>
```

## 3. 事前準備

| 需求 | 說明 |
| --- | --- |
| 作業系統與處理器 | Windows 10／11（64 位元）或 Linux；處理器須為 x86_64（AMD64）。目前僅提供 AMD64 映像檔，不提供 ARM64 |
| Docker | Windows：安裝 Docker Desktop（選用 WSL 2），開啟後左下角顯示 **Engine running**。Linux：Docker Engine＋Compose 外掛 |
| 磁碟 | 映像檔約 1 GB；資料另計，大檔案的處理暫存也放在資料磁碟區，請預留空間 |
| 記憶體 | 資料量越大，所需記憶體越多。100 萬筆實測容器峰值約 2.5 GiB；500 萬筆建議 Docker 可用記憶體 10 GB 以上（實測峰值約 7 GiB）。Docker Desktop（WSL 2）預設僅取用主機記憶體之一半，不足時應調高 |
| 網路 | 只有方式一、三需要。方式二安裝時不需要網路 |

確認 Docker 可用：

```powershell
docker version
docker compose version
```

先建立一個**全新的**安裝資料夾，之後的 `docker-compose.yml`、`.env` 都放這裡：

{{< callout type="warning" >}}
**不得使用已在使用之資料夾。** 先前的安裝（兩容器架構）將 `C:\open-pets\.env`（鹽值與金鑰）存放於 `C:\open-pets`；於同一資料夾放置新的 `.env` 將**覆蓋既有之鹽值與金鑰**，之後之雜湊結果即無法與既有資料比對。下列一律使用新名稱 `open-pets-app`。
{{< /callout >}}

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
New-Item -ItemType Directory -Force C:\open-pets-app | Out-Null
cd C:\open-pets-app
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
mkdir -p ~/open-pets-app && cd ~/open-pets-app
```
{{< /tab >}}
{{< /tabs >}}

後續指令均在這個安裝資料夾內執行。**路徑請改成您電腦上實際的資料夾：** `C:\open-pets-app`、`~/open-pets-app` 僅為範例，請換成您實際要使用的路徑，後續指令中的路徑也請一併換成同一個。

## 4. 方式一：容器映像檔（GHCR）

{{< callout type="info" >}}
下面的指令都在終端機貼上執行，並要先 `cd` 進安裝資料夾。`OPEN_PETS_IMAGE=...` 這種 `名稱=值` 是寫在 `.env` **檔案裡**的內容，不是終端機指令，直接輸入會出現「無法辨識」。
{{< /callout >}}

1. 下載該版本的 `docker-compose.yml`（將版本號替換為欲安裝的編號）：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    $v = '2.1.3'
    Invoke-WebRequest -UseBasicParsing "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/docker-compose.yml" -OutFile docker-compose.yml
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    v=2.1.3
    curl -fsSLO "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/docker-compose.yml"
    ```
    {{< /tab >}}
    {{< /tabs >}}

2. 建立 `.env`（兩行：映像檔位置與版本）。以指令建立，不得以記事本另存（易變成 `.env.txt` 或帶 BOM，致 compose 無法讀取）：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    @"
    OPEN_PETS_IMAGE=ghcr.io/ttcwei016/open-pets-app
    OPEN_PETS_VERSION=$v
    "@ | Set-Content -Encoding ascii .env
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    printf 'OPEN_PETS_IMAGE=ghcr.io/ttcwei016/open-pets-app\nOPEN_PETS_VERSION=%s\n' "$v" > .env
    ```
    {{< /tab >}}
    {{< /tabs >}}

    確認內容（應有兩行）：`Get-Content .env`（Windows）或 `cat .env`（Linux）。

3. 套件若是私有的，先用 GitHub 的 `read:packages` 權限登入（公開的不需要）：

    ```powershell
    docker login ghcr.io -u <GitHub 帳號>
    ```

4. 取得映像檔並啟動，並確認容器狀態：

    ```powershell
    docker compose pull
    docker compose up -d
    docker compose ps
    ```

接著做[第 7 節](#7-啟動後建立管理員並確認)。要驗證映像檔確實是官方建置的，見[第 12 節](#12-驗證映像檔來源)。

## 5. 方式二：離線安裝

交付包資料夾內的檔案：

| 檔案 | 用途 |
| --- | --- |
| `open-pets-app_<版本>.tar.gz` | 映像檔（`docker load` 可直接讀取，無須先解壓縮） |
| `docker-compose.yml`、`docker-compose.lan.yml` | 啟動設定：本機（預設）、內網（內建 HTTPS） |
| `Caddyfile.lan` | 內網模式的 Caddy 設定（一般無須修改） |
| `open-pets.ps1`、`open-pets.sh` | 安裝與切換模式安裝工具（預設版本已換成該版） |
| `env.example` | 設定範本，複製成 `.env` |
| `SHA256SUMS.txt` | 完整性檢查碼；交付時請另用安全管道確認一份 |
| `README_Docker.md`、`REBUILD.md` | 安裝說明、重新建置說明 |
| `open-pets-source_<版本>.zip` | 全部原始碼（前端與 `backend/`） |
| `LICENSE`、`THIRD_PARTY_NOTICES.txt`、`FRONTEND_THIRD_PARTY_LICENSES.md`、`FRONTEND_LICENSES_FULLTEXT.txt`、`image-sbom.cdx.json`、`frontend-sbom.cdx.json` | 授權聲明與軟體物料清單（映像檔、前端各一份） |

1. 把整個資料夾複製到主機，並在終端機切換到該資料夾（下列路徑依實際位置調整）：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    cd C:\open-pets-app
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    cd ~/open-pets-app
    ```
    {{< /tab >}}
    {{< /tabs >}}

2. 核對完整性（結果要與另一條管道取得的一致）：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    Get-FileHash .\open-pets-app_<版本>.tar.gz -Algorithm SHA256
    ```
    把結果與 `SHA256SUMS.txt` 裡該檔案那一行比對。
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    sha256sum -c SHA256SUMS.txt
    ```
    每個檔案都要顯示 `OK`。
    {{< /tab >}}
    {{< /tabs >}}

3. 匯入映像檔：

    ```powershell
    docker load -i open-pets-app_<版本>.tar.gz
    ```

4. 把 `env.example` 複製成 `.env`（只有一行 `OPEN_PETS_VERSION=<版本>`），啟動：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    Copy-Item env.example .env
    docker compose up -d
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    cp env.example .env
    docker compose up -d
    ```
    {{< /tab >}}
    {{< /tabs >}}

整個流程不需要網路，映像檔不會連到外部網站，前端也不載入外部字型或腳本。接著做[第 7 節](#7-啟動後建立管理員並確認)。

## 6. 方式三：原始碼

適合想檢視程式碼、重新建置，或依授權替換第三方元件的人。完整步驟見交付包的 `REBUILD.md`，基本流程如下。

1. 取得原始碼，擇一進行（兩種方式都會進入 `open-pets` 資料夾；`$v` 為版本號）：

    **方式 A：解開交付包內的 `open-pets-source_<版本>.zip`**

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    $v = '2.1.3'
    Expand-Archive .\open-pets-source_$v.zip -DestinationPath .
    cd .\open-pets
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    v=2.1.3
    unzip open-pets-source_$v.zip
    cd open-pets
    ```
    {{< /tab >}}
    {{< /tabs >}}

    **方式 B：clone GitHub repo 的同一版本**

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    $v = '2.1.3'
    git clone --branch v$v --depth 1 https://github.com/TTCWei016/Open-PETs.git open-pets
    cd .\open-pets
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    v=2.1.3
    git clone --branch v$v --depth 1 https://github.com/TTCWei016/Open-PETs.git open-pets
    cd open-pets
    ```
    {{< /tab >}}
    {{< /tabs >}}

2. 在 `open-pets` 資料夾建置映像檔（需要 Docker `buildx` 與網路）：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    docker buildx build -f docker/Dockerfile --build-arg OPEN_PETS_VERSION=$v -t open-pets-app:$v --load .
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    docker buildx build -f docker/Dockerfile --build-arg OPEN_PETS_VERSION=$v -t open-pets-app:$v --load .
    ```
    {{< /tab >}}
    {{< /tabs >}}

3. 建立安裝資料夾，把 `docker/docker-compose.yml` 複製進去，建立 `.env`（一行，版本號填入建置時使用的編號），再啟動（資料夾路徑請改成您電腦上實際的位置）：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    New-Item -ItemType Directory -Force C:\open-pets-app | Out-Null
    Copy-Item docker\docker-compose.yml C:\open-pets-app\
    cd C:\open-pets-app
    "OPEN_PETS_VERSION=$v" | Set-Content -Encoding ascii .env
    docker compose up -d
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    mkdir -p ~/open-pets-app
    cp docker/docker-compose.yml ~/open-pets-app/
    cd ~/open-pets-app
    echo "OPEN_PETS_VERSION=$v" > .env
    docker compose up -d
    ```
    {{< /tab >}}
    {{< /tabs >}}

{{< callout type="info" >}}
自行重建之映像檔，其 digest 必與官方版本不同（前端打包工具每次輸出之檔名雜湊均可能不同，功能相同）。確認所取得者為官方版本時，應使用方式一之 digest 與簽章，或方式二之 SHA256，不得以重建之結果比對。
{{< /callout >}}

替換 fpdf2（LGPL-3.0）等元件：修改 `backend/pyproject.toml`，在 `backend/` 執行 `uv lock`，再重新建置。細節見 `REBUILD.md`。

## 7. 啟動後：建立管理員並確認

1. 確認容器狀態是 `healthy`（剛啟動約 40 秒內會顯示 `starting`）：

    ```powershell
    docker ps
    ```

2. 建立第一個管理員。系統沒有預設帳號；指令會互動詢問帳號與密碼，密碼不會留在指令歷史：

    ```powershell
    docker exec -it open-pets python /opt/openpets/openpets_server.py create-admin
    ```

    - 帳號建議用 Email。密碼至少 12 個字元，要有大寫、小寫、數字、符號。管理員本人設定的密碼不強制首次變更；其後由管理員在網頁建立或重設密碼的帳號，使用者首次登入時須先變更密碼才能使用系統（適用版本：v2.0.1 之後的版本；v2.0.1 及更早版本沒有此機制。）。
    - 已經有帳號時，這個指令會拒絕執行。其他使用者由管理員登入網頁，在「系統設定 → 帳號與權限管理」建立，系統不開放自行註冊。
    - 容器名稱以 `docker ps` 為準。用安裝工具安裝、而這台電腦已有同名容器時，名稱會是 `open-pets-app`。

3. 在這台電腦的瀏覽器開 **http://localhost:8080**，用剛建立的帳號登入。
4. 上傳一份測試 CSV，完成一次 K-匿名化並下載結果。操作見[前端操作說明](../frontend/)。

API 互動文件（Swagger）在 **http://localhost:8080/docs**，用法見 [API 使用說明](../api/)。

{{< callout type="info" >}}
**8080 埠被佔用**（`port is already allocated`）：把 `.env` 的 `OPEN_PETS_PORT` 改成任一空的埠（例如 8081）並重新啟動，網址改用該埠。指令如下：
{{< /callout >}}

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
(Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_PORT)=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env @('OPEN_PETS_PORT=8081')
docker compose up -d
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sed -i '/^\(OPEN_PETS_PORT\)=/d' .env
printf '%s\n' 'OPEN_PETS_PORT=8081' >> .env
docker compose up -d
```
{{< /tab >}}
{{< /tabs >}}

## 8. 兩種模式：本機、內網

同一個映像檔，以環境變數 `OPEN_PETS_MODE` 選擇模式。預設為**本機**，無須設定。

| | 本機（預設） | 內網 |
| --- | --- | --- |
| `OPEN_PETS_MODE` | `local`（`offline` 亦接受，視為 `local`） | `lan` |
| 適用 | 一台電腦、無網路環境 | **同一個內網**的多台電腦，用內網 IP 或主機名稱連線 |
| 啟動指令 | `docker compose up -d` | `docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d` |
| HTTPS | 不需要（本機） | **內建 Caddy HTTPS**（私有 CA，使用者電腦要信任根憑證） |
| 必填設定 | 無 | `.env` 的 `OPEN_PETS_ALLOWED_HOSTS=內網IP,主機名稱`（例如 `192.168.1.20,pets-server`） |
| 「系統維運日誌」分頁（系統設定內） | 隱藏 | 顯示（管理員查看全站登入與 API 紀錄） |
| 章節 | 第 7 節 | [第 9 節](#9-開放給其他電腦內網) |

- 內網模式的 `OPEN_PETS_ALLOWED_HOSTS` 沒設定時，`docker compose` 會直接顯示錯誤（`required variable OPEN_PETS_ALLOWED_HOSTS is missing a value`），不會啟動。
- 兩種模式的資料、帳號、稽核紀錄與金鑰格式相同，可以直接切換：停止容器，改用另一個啟動指令，資料磁碟區不變。
- `OPEN_PETS_MODE` 填了 `local`、`offline`、`lan` 以外的值，容器啟動時會顯示錯誤並結束（`docker logs` 看得到原因），不會悄悄退回預設。
- `OPEN_PETS_MODE` 設成 `online` 會被拒絕，並提示改用 `lan` 或 `local`；先前安裝的資料夾的處理方式見 [9-6](#9-6-沿用先前安裝的資料夾)。

### 用安裝工具切換，或手動切換

**用安裝工具（建議）：** 在安裝資料夾執行 `.\open-pets.ps1 mode local` 或 `mode lan`（Linux 用 `./open-pets.sh`）。工具將修改 `.env` 與設定檔並重新啟動，資料不致遺失。細節見[新手快速上手的第 5 步](../quickstart/#第-5-步切換模式)。

**手動：** 工具實際上僅在 `.env` 寫入下列各行，之後直接執行 `docker compose up -d` 即會套用正確的設定檔，無須每次輸入冗長的 `-f` 參數：

| 模式 | `.env` 要有的行 |
| --- | --- |
| 本機 | `OPEN_PETS_MODE=local`<br>`COMPOSE_PATH_SEPARATOR=:`<br>`COMPOSE_FILE=docker-compose.yml` |
| 內網 | `OPEN_PETS_MODE=lan`<br>`OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server`<br>`COMPOSE_PATH_SEPARATOR=:`<br>`COMPOSE_FILE=docker-compose.yml:docker-compose.lan.yml` |

以下指令會寫入上表的各行並套用（先移除同名的舊設定行；`.env` 以無 BOM 的 ASCII 儲存）。`docker compose up -d --remove-orphans` 會把用不到的容器（例如從內網切回本機時的 HTTPS 容器）一併移除，資料不受影響。

**切換為本機：**

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
(Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_MODE|COMPOSE_PATH_SEPARATOR|COMPOSE_FILE)=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env @('OPEN_PETS_MODE=local','COMPOSE_PATH_SEPARATOR=:','COMPOSE_FILE=docker-compose.yml')
docker compose up -d --remove-orphans
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sed -i '/^\(OPEN_PETS_MODE\|COMPOSE_PATH_SEPARATOR\|COMPOSE_FILE\)=/d' .env
printf '%s\n' 'OPEN_PETS_MODE=local' 'COMPOSE_PATH_SEPARATOR=:' 'COMPOSE_FILE=docker-compose.yml' >> .env
docker compose up -d --remove-orphans
```
{{< /tab >}}
{{< /tabs >}}

**切換為內網**（先依 [9-2](#9-2-取得設定檔並啟動) 取得 `docker-compose.lan.yml` 與 `Caddyfile.lan`，網址依 [9-1](#9-1-先決定使用者輸入的網址) 填寫）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
(Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_MODE|OPEN_PETS_ALLOWED_HOSTS|COMPOSE_PATH_SEPARATOR|COMPOSE_FILE)=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env @('OPEN_PETS_MODE=lan','OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server','COMPOSE_PATH_SEPARATOR=:','COMPOSE_FILE=docker-compose.yml:docker-compose.lan.yml')
docker compose up -d --remove-orphans
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sed -i '/^\(OPEN_PETS_MODE\|OPEN_PETS_ALLOWED_HOSTS\|COMPOSE_PATH_SEPARATOR\|COMPOSE_FILE\)=/d' .env
printf '%s\n' 'OPEN_PETS_MODE=lan' 'OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server' 'COMPOSE_PATH_SEPARATOR=:' 'COMPOSE_FILE=docker-compose.yml:docker-compose.lan.yml' >> .env
docker compose up -d --remove-orphans
```
{{< /tab >}}
{{< /tabs >}}

`.env` 其他可設定的欄位：

| 變數 | 用途 | 未設定時 |
| --- | --- | --- |
| `OPEN_PETS_VERSION` | 映像檔版本 | 檔內預設版本 |
| `OPEN_PETS_IMAGE` | 映像檔名稱（用 GHCR 時填 `ghcr.io/ttcwei016/open-pets-app`） | `open-pets-app` |
| `OPEN_PETS_MODE` | 模式：`local`、`lan` | `local` |
| `OPEN_PETS_PORT` | 應用程式在本機的埠 | 8080 |
| `OPEN_PETS_CONTAINER_NAME` | 容器名稱（同一台電腦裝多份時用） | `open-pets` |
| `OPEN_PETS_BIND` | 應用程式埠綁定的網卡位址；僅在不使用 HTTPS、直接以 HTTP 開放內網時才變更（不建議） | `127.0.0.1`（僅限本機） |
| `OPEN_PETS_HTTPS_PORT`、`OPEN_PETS_HTTPS_BIND` | 內網模式 HTTPS 代理對內網開放的埠與網卡位址 | 443、`0.0.0.0` |
| `OPEN_PETS_ALLOWED_HOSTS` | 允許的網址（內網 IP 或主機名稱），逗號分隔、**不加空格**，用來擋 DNS rebinding；內網模式的憑證也依這份清單簽發 | 本機模式不限制 |
| `OPEN_PETS_MAX_UPLOAD_MB` | 單次上傳上限（MB）。資料經資料預先處理（例如雜湊）後會變大，500 萬列約從 0.64 增為 1.06 GiB，處理大型資料集時請調高（建議 2048），並一併調高 `OPEN_PETS_ASYNC_MEMORY_MB` | 1024 |
| `OPEN_PETS_ASYNC_MEMORY_MB` | 非同步任務的暫存記憶體額度（MB，含上傳、任務輸入與尚未下載的結果）；超過回 429「伺服器暫存空間不足」。調高上傳上限時建議設 4096。2.1.2 起寫在 `.env` 即生效；2.1.1 及更早之 `docker-compose.yml` 未傳入此變數，須於 `environment` 區段加入 `OPEN_PETS_ASYNC_MEMORY_MB: 4096` | 2048 |
| `OPEN_PETS_DEFAULT_SALT`、`OPEN_PETS_SYSTEM_MASTER_KEY`、`OPEN_PETS_JWT_SECRET` | 要把金鑰與資料分開保管時才填（各 64 字元隨機字串，環境變數優先於自動產生的） | 第一次啟動自動產生 |

修改 `.env` 後執行 `docker compose up -d`，容器會用新設定重建。

### 修改 `.env` 的指令

`.env` 位於安裝資料夾，下列指令均在該資料夾執行。做法是先移除同名的舊設定行再寫入，重複執行不會產生重複行，並以無 BOM 的 ASCII 儲存（compose 才讀得到第一行）。以 `OPEN_PETS_PORT` 為例，其他變數請替換名稱與值。

**設定一個變數：**

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
(Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_PORT)=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env @('OPEN_PETS_PORT=8081')
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sed -i '/^\(OPEN_PETS_PORT\)=/d' .env
printf '%s\n' 'OPEN_PETS_PORT=8081' >> .env
```
{{< /tab >}}
{{< /tabs >}}

**同時設定多個變數**（名稱以 `|` 分隔，列出要覆寫的全部變數）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
(Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_MODE|OPEN_PETS_ALLOWED_HOSTS)=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env @('OPEN_PETS_MODE=lan','OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server')
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sed -i '/^\(OPEN_PETS_MODE\|OPEN_PETS_ALLOWED_HOSTS\)=/d' .env
printf '%s\n' 'OPEN_PETS_MODE=lan' 'OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server' >> .env
```
{{< /tab >}}
{{< /tabs >}}

**查看目前內容：**

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
Get-Content .env
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
cat .env
```
{{< /tab >}}
{{< /tabs >}}

設定完成後執行 `docker compose up -d` 套用。

## 9. 開放給其他電腦（內網）

預設僅這台電腦（`127.0.0.1`）可連入（本機模式）。如需讓**同一個內網**的其他電腦以瀏覽器使用，請採用「內網模式（lan）」（9-1 至 9-5）：主機另啟動一個 Caddy 容器終止 HTTPS，憑證由 Caddy 內建的私有 CA 簽發，**無須對外網路，亦無須申請網域或 Let's Encrypt**。應用程式本身的 8080 僅綁定本機，其他電腦只能經由 HTTPS 連線。

本系統**不提供**對網際網路開放的模式（先前安裝的資料夾的處理方式見 [9-6](#9-6-沿用先前安裝的資料夾)）。

### 9-1. 先決定使用者輸入的網址

使用者會在瀏覽器輸入 `https://<網址>`。網址可以是主機的內網 IP（例如 `192.168.1.20`）、內網 DNS 的主機名稱（例如 `pets-server`），或兩者都有。

- **建議把主機 IP 固定下來**（路由器的 DHCP 保留，或在主機設固定 IP）。IP 變了，憑證與使用者的書籤都要跟著改。
- 查主機 IP：Windows 執行 `ipconfig`，找「IPv4 位址」；Linux 執行 `hostname -I`。
- 在安裝資料夾的 `.env` 加入這份清單（逗號分隔，**逗號前後不得有空格**），**使用者將輸入之每個網址均須列入**：

    ```text
    OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server
    ```

    這份清單同時是應用程式的主機名稱檢查（漏列的網址會得到 400 `Invalid host header`）和憑證要簽發的名稱。以指令寫入（先移除舊的同名行；其他變數的寫法見[修改 `.env` 的指令](#修改-env-的指令)）：

    {{< tabs >}}
    {{< tab name="Windows（PowerShell）" >}}
    ```powershell
    (Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_ALLOWED_HOSTS)=' } | Set-Content -Encoding ascii .env
    Add-Content -Encoding ascii .env @('OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server')
    ```
    {{< /tab >}}
    {{< tab name="Linux（bash）" >}}
    ```bash
    sed -i '/^\(OPEN_PETS_ALLOWED_HOSTS\)=/d' .env
    printf '%s\n' 'OPEN_PETS_ALLOWED_HOSTS=192.168.1.20,pets-server' >> .env
    ```
    {{< /tab >}}
    {{< /tabs >}}
- 清單裡有 IP 時，**第一個 IP 是「沒有送主機名稱」的連線所用的預設憑證**。用 IP 當網址時瀏覽器不會送主機名稱，所以主機有多個 IP 時，請把使用者實際會用的那個放最前面。
- **更換網路、IP 變動時**，須將新 IP 補入清單（舊 IP 可保留）：`mode lan -Hosts 新IP,舊IP`，或改 `.env` 後 `docker compose up -d`。根憑證不會改變，使用者無須重新信任。

### 9-2. 取得設定檔並啟動

從該版本的 [Releases 頁](https://github.com/TTCWei016/Open-PETs/releases)（離線交付包裡也有）取得這兩個檔案，放在安裝資料夾（和 `docker-compose.yml` 同一處）。

| 檔案 | 用途 |
| --- | --- |
| `docker-compose.lan.yml` | 內網模式：設定 `OPEN_PETS_MODE=lan`，多開 Caddy 容器終止 HTTPS |
| `Caddyfile.lan` | Caddy 設定，由 compose 掛載，一般無須修改 |

在安裝資料夾下載這兩個檔案（`$v` 為版本號，與方式一相同；離線交付包內已含，直接複製到安裝資料夾即可）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
$v = '2.1.3'
Invoke-WebRequest -UseBasicParsing "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/docker-compose.lan.yml" -OutFile docker-compose.lan.yml
Invoke-WebRequest -UseBasicParsing "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/Caddyfile.lan" -OutFile Caddyfile.lan
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
v=2.1.3
curl -fsSLO "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/docker-compose.lan.yml"
curl -fsSLO "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/Caddyfile.lan"
```
{{< /tab >}}
{{< /tabs >}}

{{< callout type="warning" >}}
**離線環境要先帶 Caddy 映像檔。** `docker-compose.lan.yml` 以摘要值（sha256）指定 `caddy:2.11.9`。同一標籤可能被重新發布，只用標籤下載會拿到不同版本，離線主機啟動時會嘗試連網下載而失敗，所以要依下列指令用摘要值下載。
{{< /callout >}}

在有網路的電腦執行：

```powershell
$d = 'caddy:2.11.9@sha256:0c2243efcf437ab7f7a978f1027fcf0d4f9be8a75df27b1b3fbc5dbe0ffa8cf0'
docker pull $d
docker tag $d caddy:2.11.9
docker save -o caddy.tar caddy:2.11.9
```

把 `caddy.tar` 帶到主機後執行 `docker load -i caddy.tar`，再用 `docker images --digests caddy` 確認摘要值相同。

啟動（兩個檔案疊加）：

```powershell
docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d
docker ps
```

應該看到兩個容器：`open-pets`（`healthy`）與 `open-pets-proxy-1`（`Up`）。沒設定 `OPEN_PETS_ALLOWED_HOSTS` 時，`docker compose` 會直接顯示錯誤，不會啟動。

### 9-3. 開放防火牆

內網其他電腦要連到主機的 443 埠：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
用**系統管理員身分**開 PowerShell：

```powershell
New-NetFirewallRule -DisplayName "Open-PETs HTTPS 443" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sudo ufw allow 443/tcp   # 以 ufw 為例；其他防火牆請用對應的指令
```
{{< /tab >}}
{{< /tabs >}}

主機的 443 已被佔用時，把 `.env` 的 `OPEN_PETS_HTTPS_PORT` 改成 8443、防火牆也開放 8443，使用者的網址要加上埠：`https://192.168.1.20:8443`。指令如下（防火牆指令需以系統管理員身分執行）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
(Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_HTTPS_PORT)=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env @('OPEN_PETS_HTTPS_PORT=8443')
docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d
New-NetFirewallRule -DisplayName "Open-PETs HTTPS 8443" -Direction Inbound -Protocol TCP -LocalPort 8443 -Action Allow
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sed -i '/^\(OPEN_PETS_HTTPS_PORT\)=/d' .env
printf '%s\n' 'OPEN_PETS_HTTPS_PORT=8443' >> .env
docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d
sudo ufw allow 8443/tcp
```
{{< /tab >}}
{{< /tabs >}}

**測試連得通不通**（在使用者電腦執行，要顯示 `TcpTestSucceeded : True`）：

```powershell
Test-NetConnection 192.168.1.20 -Port 443
```

### 9-4. 讓使用者電腦信任根憑證

憑證是 Caddy 的私有 CA 簽發的，使用者電腦要**信任這個 CA 的根憑證**，瀏覽器才不會顯示「您的連線不是私人連線」。每台使用者電腦做一次。

**以安裝工具一次完成：** `.\open-pets.ps1 export-ca`（Linux：`./open-pets.sh export-ca`）會匯出 `open-pets-ca.crt`，並產生已填入網址與憑證指紋的使用者說明檔 `open-pets-user-guide.txt`。下列為手動做法。

1. 在主機匯出根憑證（僅含憑證，不含私鑰，可安全提供給使用者）：

    ```powershell
    docker compose -f docker-compose.yml -f docker-compose.lan.yml cp proxy:/data/caddy/pki/authorities/local/root.crt ./open-pets-ca.crt
    ```

2. 把 `open-pets-ca.crt` 交給使用者（隨身碟、內網檔案伺服器或 Email 都可以），並在每台使用者電腦安裝成「受信任的根憑證授權單位」：

    {{< tabs >}}
    {{< tab name="Windows" >}}
    在使用者電腦用**系統管理員身分**開 PowerShell：

    ```powershell
    certutil -addstore -f Root open-pets-ca.crt
    ```

    或連按兩下 `open-pets-ca.crt` → 安裝憑證 → 本機電腦 → 選「將所有憑證放入以下的存放區」→ 受信任的根憑證授權單位。Chrome 與 Edge 使用 Windows 的憑證存放區，裝好後重開瀏覽器即可。公司有網域時，可用群組原則一次佈署到所有電腦。
    {{< /tab >}}
    {{< tab name="macOS" >}}
    ```bash
    sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain open-pets-ca.crt
    ```
    {{< /tab >}}
    {{< tab name="Firefox" >}}
    Firefox 有自己的憑證存放區：設定 → 隱私權與安全性 → 憑證 → 檢視憑證 → 憑證機構 → 匯入 `open-pets-ca.crt`，勾選「信任這個 CA 來識別網站」。
    {{< /tab >}}
    {{< /tabs >}}

3. 使用者開啟 `https://192.168.1.20`，網址列應顯示鎖頭，出現登入頁。**網址須替換為實際使用的網址**，即 [9-1](#9-1-先決定使用者輸入的網址) 填入 `OPEN_PETS_ALLOWED_HOSTS` 的其中一個（使用安裝工具時為 `mode lan -Hosts` 所帶的值）。**必須使用 `https://`**，僅輸入 IP 會走 `http://`（80 埠無服務）而逾時；輸入清單中沒有的網址，會得到 400 `Invalid host header` 或憑證名稱不符。

{{< callout type="warning" >}}
**根憑證的私鑰在主機的 `caddy-data` 磁碟區，應列為機密保管，並一併備份。** 主機更換、重裝或 `caddy-data` 遺失後，Caddy 將產生新的根憑證，所有使用者電腦均須重新信任。**不得將根憑證置於網際網路供人下載安裝**，信任該憑證之電腦將信任此 CA 簽發之任何憑證。
{{< /callout >}}

### 9-5. 憑證的更新

Caddy 簽發的內網憑證預設有效期約 12 小時，容器執行中會自動續期，無須處理；根憑證有效期約 10 年。只要 `proxy` 容器持續執行（已設定 `restart: unless-stopped`），使用者不會遇到憑證過期。

### 不使用 HTTPS 的簡化做法（不建議）

只在可信任、隔離的內網做測試時才用。帳號密碼與資料會以明文在內網傳輸，瀏覽器在非 HTTPS 網址也會停用部分功能（例如設定檔頁的「複製 JSON」按鈕）。在 `.env` 設定（不使用 `docker-compose.lan.yml`，所以沒有 Caddy 容器）：

```text
OPEN_PETS_MODE=lan
OPEN_PETS_BIND=0.0.0.0
OPEN_PETS_ALLOWED_HOSTS=192.168.1.20
```

以指令寫入（同時移除 `COMPOSE_FILE` 等設定，避免疊加 `docker-compose.lan.yml`），開放防火牆 8080 並啟動，使用者再開 `http://192.168.1.20:8080`（防火牆指令需以系統管理員身分執行）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
(Get-Content .env) | Where-Object { $_ -notmatch '^(OPEN_PETS_MODE|OPEN_PETS_BIND|OPEN_PETS_ALLOWED_HOSTS|COMPOSE_PATH_SEPARATOR|COMPOSE_FILE)=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env @('OPEN_PETS_MODE=lan','OPEN_PETS_BIND=0.0.0.0','OPEN_PETS_ALLOWED_HOSTS=192.168.1.20')
New-NetFirewallRule -DisplayName "Open-PETs HTTP 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
docker compose up -d
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
sed -i '/^\(OPEN_PETS_MODE\|OPEN_PETS_BIND\|OPEN_PETS_ALLOWED_HOSTS\|COMPOSE_PATH_SEPARATOR\|COMPOSE_FILE\)=/d' .env
printf '%s\n' 'OPEN_PETS_MODE=lan' 'OPEN_PETS_BIND=0.0.0.0' 'OPEN_PETS_ALLOWED_HOSTS=192.168.1.20' >> .env
sudo ufw allow 8080/tcp
docker compose up -d
```
{{< /tab >}}
{{< /tabs >}}

### 9-6. 沿用先前安裝的資料夾

**以 `online` 設定安裝的資料夾：**

1. 在安裝資料夾執行 `.\open-pets.ps1 mode lan -Hosts 內網IP`（Linux：`./open-pets.sh mode lan --hosts 內網IP`），或僅供本機使用時執行 `mode local`。工具將修改 `.env`、下載所需之設定檔並重新啟動，**資料（帳號、處理紀錄、稽核紀錄、金鑰）不致遺失**。
2. 未使用安裝工具時：把 `.env` 的 `OPEN_PETS_MODE` 改成 `lan`、`COMPOSE_FILE` 改成 `docker-compose.yml:docker-compose.lan.yml`，並補上 `docker-compose.lan.yml` 與 `Caddyfile.lan`。依序進行：先依 [9-2](#9-2-取得設定檔並啟動) 下載兩個檔案，再執行 [8 的「切換為內網」](#用安裝工具切換或手動切換)指令。
3. 映像檔若仍以 `OPEN_PETS_MODE=online` 啟動，會拒絕啟動並說明上面的做法，不會悄悄改變對網路的開放範圍。
4. 安裝工具的 `update` 遇到這類資料夾時，會先提示切換模式，再進行更新。

**要讓貴單位外面的人使用**：本專案不提供這種模式，也不提供對外網域的反向代理範例與支援。若仍要自行對外開放，請由貴單位資訊人員另行評估網域、憑證、HTTPS、防護與存取控制，並自行承擔對外開放的資安責任；應用程式本身之 8080 埠不得直接對外開放。

## 10. 更新與退回

資料與金鑰都在磁碟區 `open-pets-data`，換映像檔不會遺失。**使用安裝工具最為簡便：** `.\open-pets.ps1 update 新版本號`（更新前自動備份）。手動做法：

**1. 把 `.env` 的 `OPEN_PETS_VERSION` 改成新的版本號**（三種方式相同；`<新版本>` 請替換為實際編號）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
$v = '<新版本>'
(Get-Content .env) | Where-Object { $_ -notmatch '^OPEN_PETS_VERSION=' } | Set-Content -Encoding ascii .env
Add-Content -Encoding ascii .env "OPEN_PETS_VERSION=$v"
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
v='<新版本>'
sed -i '/^OPEN_PETS_VERSION=/d' .env
echo "OPEN_PETS_VERSION=$v" >> .env
```
{{< /tab >}}
{{< /tabs >}}

**2. 依取得方式更新映像檔並重建容器：**

{{< tabs >}}
{{< tab name="方式一：GHCR" >}}
```powershell
docker compose pull
docker compose up -d
```
{{< /tab >}}
{{< tab name="方式二：離線" >}}
核對新的 `open-pets-app_<新版本>.tar.gz` 的 SHA256（Windows 用 `Get-FileHash`，Linux 用 `sha256sum -c`），再載入映像檔並啟動：

```powershell
Get-FileHash .\open-pets-app_$v.tar.gz -Algorithm SHA256
docker load -i open-pets-app_$v.tar.gz
docker compose up -d
```

```bash
sha256sum -c SHA256SUMS.txt
docker load -i open-pets-app_$v.tar.gz
docker compose up -d
```
{{< /tab >}}
{{< tab name="方式三：原始碼" >}}
取得新版原始碼並重建（步驟見[第 6 節](#6-方式三原始碼)），再回到安裝資料夾（路徑依實際位置調整）啟動：

```powershell
cd C:\open-pets-app
docker compose up -d
```
{{< /tab >}}
{{< /tabs >}}

更新後確認 `docker ps` 為 `healthy`，並登入網頁確認。

**退回先前的版本號：** 把 `OPEN_PETS_VERSION` 改回先前的版本號（指令同上，將 `$v` 設為先前的編號），再執行 `docker compose up -d`（先前的映像檔仍在本機時無須重新取得）。

版本一律指定明確的版號，不使用 `latest`（交付包與 GHCR 都不提供），避免無意間更新。

## 11. 備份與還原

需要備份的只有磁碟區 `open-pets-data`：帳號資料庫、處理紀錄、稽核紀錄與自動產生的金鑰。**使用安裝工具最為簡便：** `.\open-pets.ps1 backup`。手動做法如下。

{{< callout type="warning" >}}
**金鑰與稽核紀錄為一組，應一併備份，並列為機密保管。** 鹽值（`OPEN_PETS_DEFAULT_SALT`）遺失或變更後，新產生之雜湊結果將無法與既有資料比對；簽章金鑰（`OPEN_PETS_SYSTEM_MASTER_KEY`）變更後，既有之稽核紀錄無法再驗證。內網模式另須備份 `caddy-data`（根憑證之私鑰）。
{{< /callout >}}

下面用映像檔本身執行 `tar`（無須另外下載映像檔，離線環境亦可使用）。磁碟區的實際名稱以 `docker volume ls` 為準，用 compose 啟動時是 `open-pets_open-pets-data`。指令裡的映像檔 `open-pets-app:<版本>`，用方式一（GHCR）時請換成 `ghcr.io/ttcwei016/open-pets-app:<版本>`。

**備份**（先停服務，避免資料庫寫到一半）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
docker compose stop
docker run --rm --user root --entrypoint tar `
  -v open-pets_open-pets-data:/data -v "${PWD}:/backup" `
  open-pets-app:<版本> czf /backup/open-pets-data.tgz -C /data .
docker compose start
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
docker compose stop
docker run --rm --user root --entrypoint tar \
  -v open-pets_open-pets-data:/data -v "$PWD:/backup" \
  open-pets-app:<版本> czf /backup/open-pets-data.tgz -C /data .
docker compose start
```
{{< /tab >}}
{{< /tabs >}}

**還原**（到新的磁碟區或新主機；先 `docker compose down`，不得沿用舊的磁碟區）：

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
```powershell
docker volume create open-pets_open-pets-data
docker run --rm --user root --entrypoint sh `
  -v open-pets_open-pets-data:/data -v "${PWD}:/backup" `
  open-pets-app:<版本> -c "tar xzf /backup/open-pets-data.tgz -C /data && chown -R 10001:10001 /data"
docker compose up -d
```
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
docker volume create open-pets_open-pets-data
docker run --rm --user root --entrypoint sh \
  -v open-pets_open-pets-data:/data -v "$PWD:/backup" \
  open-pets-app:<版本> -c "tar xzf /backup/open-pets-data.tgz -C /data && chown -R 10001:10001 /data"
docker compose up -d
```
{{< /tab >}}
{{< /tabs >}}

還原後登入網頁，並執行 `docker exec open-pets python /opt/openpets/openpets_server.py verify-log`，確認稽核紀錄驗證通過。

## 12. 驗證映像檔來源

映像檔由本專案的 GitHub Actions 建置，並用 cosign 簽署（無金鑰簽章）。Release 說明裡有該版本的映像檔 digest 與驗證指令。驗證要能連到 Sigstore。

**不想安裝 cosign：用 Docker 執行（建議）。** 把 `sha256:<digest>` 換成 Release 說明裡的 digest：

```powershell
docker run --rm gcr.io/projectsigstore/cosign:latest verify "ghcr.io/ttcwei016/open-pets-app@sha256:<digest>" --certificate-identity-regexp '^https://github.com/TTCWei016/Open-PETs/\.github/workflows/docker-image\.yml@refs/tags/v' --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

看到 `The following checks were performed on each of these signatures`，且輸出裡有 `"githubWorkflowRepository":"TTCWei016/Open-PETs"` 與欲使用的版本標籤，即驗證通過。出現 `no matching signatures` 等錯誤時，**請勿使用**該映像檔。

**已安裝 [cosign](https://docs.sigstore.dev/cosign/system_config/installation/)**（Windows 可用 `winget install sigstore.cosign`）：

```bash
cosign verify ghcr.io/ttcwei016/open-pets-app@sha256:<digest> \
  --certificate-identity-regexp '^https://github.com/TTCWei016/Open-PETs/\.github/workflows/docker-image\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

**驗證離線包的 `SHA256SUMS.txt`**（先把 `SHA256SUMS.txt` 和 `SHA256SUMS.txt.sigstore.json` 放在目前資料夾；檔案可從 Release 下載）：

```powershell
docker run --rm -v "${PWD}:/w" -w /w gcr.io/projectsigstore/cosign:latest verify-blob --bundle SHA256SUMS.txt.sigstore.json --certificate-identity-regexp '^https://github.com/TTCWei016/Open-PETs/\.github/workflows/docker-image\.yml@refs/tags/v' --certificate-oidc-issuer https://token.actions.githubusercontent.com SHA256SUMS.txt
```

顯示 `Verified OK` 即為通過。確認清單未遭替換後，再用 `Get-FileHash` 或 `sha256sum -c` 核對各檔案。

- 完全隔離的環境無法驗證簽章，以 `SHA256SUMS.txt`（另一條管道取得的檢查碼）為準。
- 簽章會記在公開的 Sigstore 透明日誌，其中包含本專案的 GitHub 帳號與 repo 名稱。

## 13. 授權與原始碼

- 本軟體（前端與後端程式碼）為 MIT 授權，全文見 `LICENSE`（後端另見 `backend/LICENSE`）。
- 映像檔含開源第三方元件，授權與取得原始碼的方式見 `THIRD_PARTY_NOTICES.txt`（Python 套件）與 `FRONTEND_THIRD_PARTY_LICENSES.md`、`FRONTEND_LICENSES_FULLTEXT.txt`（前端套件清單與授權全文）。同樣的檔案也在映像檔內：`docker exec open-pets ls /licenses`。
- 其中 fpdf2（LGPL-3.0）以原始碼檔形式存在映像檔內，未經修改。要替換此元件或自行重建，請依 `REBUILD.md`。全部原始碼都在 `open-pets-source_<版本>.zip`。
- `image-sbom.cdx.json` 是映像檔的軟體物料清單（CycloneDX，由 Trivy 產製），可匯入弱點管理工具，內容為作業系統套件與 Python 套件；映像檔內附的 `frontend-sbom.cdx.json` 也會被 Trivy 一併讀入，所以另含前端 npm 套件。前端 npm 套件的完整物料清單與授權全文以 `frontend-sbom.cdx.json` 為準；內網模式用的 Caddy 是另外的映像檔，不在這兩份裡。

## 14. 移轉到甲方 GitHub 帳號

正式上線時，repo 將移至甲方之 GitHub 帳號。擇一進行：

**方式 A：GitHub 轉移所有權**（保留 Issues、Actions 設定與星號）

1. 在 `TTCWei016/Open-PETs` 的 **Settings → General → Danger Zone → Transfer ownership**，輸入甲方的帳號或組織名稱。
2. 甲方接受後，舊網址會自動導向新網址。

**方式 B：複製到甲方新建立的 repo**

1. 甲方在 GitHub 建立空的 repo（不勾選建立 README）。
2. 在已 clone 的資料夾推送全部分支與標籤：

    ```powershell
    git remote set-url origin https://github.com/<甲方組織>/<repo>.git
    git push --all origin
    git push --tags origin
    ```

**移轉後檢查**

- [ ] repo 的可見度（公開或私有）符合甲方要求。**`backend/` 在同一個 repo，repo 公開時後端原始碼也會公開。**
- [ ] 預設分支設為 `main`，並確認所有修改已合併進 `main`。
- [ ] **Settings → Branches** 為 `main` 加上分支保護：需經 Pull Request、需通過 CI 才能合併。
- [ ] **Actions** 分頁已啟用工作流程（複製過來的 repo 預設可能停用）。
- [ ] GHCR 映像檔位置會跟著帳號改變（`ghcr.io/<新擁有者小寫>/open-pets-app`）。使用者的 `.env` 要把 `OPEN_PETS_IMAGE` 改成新位置；文件、Release 說明裡的網址與 cosign 驗證指令的 repo 名稱也要一併更新。
- [ ] 重新建置時用 `OPEN_PETS_SOURCE_URL` 指向新的 repo（工作流程會自動帶入）。
- [ ] 新帳號下的 GHCR 套件可見度：公開的可匿名 `docker pull`，私有的要用 GitHub 的 `read:packages` 權限登入。
- [ ] 部署主機執行 `git remote set-url origin <新網址>`，之後 `git pull` 才會抓新位置。

## 15. GitHub Actions 自動化

repo 的 `.github/workflows/` 有四個工作流程：

| 工作流程 | 觸發 | 內容 |
| --- | --- | --- |
| `ci.yml` | 推送到 `main`、`master`，或發 Pull Request 到 `main`、`master` | 前端 `npm ci`、型別檢查與打包、`vitest`；後端 `uv sync --locked`、`pytest` |
| `docker-image.yml` | 推送 `v*` 標籤（手動執行只做建置與打包，不發佈） | 建置映像檔 → Trivy 弱點掃描（有可修補的高風險就失敗）→ 冒煙測試（腳本是 `docker/smoke_test.sh`：本機、`offline` 舊名稱、內網，並確認不合法的模式值與 `online` 會被拒絕）→ 推送 GHCR → cosign 簽章 → 產生離線交付包 → 建立 Release |
| `docker-build-check.yml` | 發 Pull Request，且修改了 `docker/`、`backend/`、`src/`、`public/`、`package*.json` 等與映像檔有關的檔案 | 建置映像檔 → 同一份冒煙測試（不推送、不簽章、不建立 Release）。讓 Dockerfile 與 Dependabot 的基底映像檔更新在合併前就被測到；不是 ruleset 的必過檢查 |
| `pages.yml` | `doc_site/` 有修改並推送到 `main` | 建置並發佈本手冊網站 |

- 結果在 repo 的 **Actions** 分頁：綠色勾勾代表通過；紅色叉叉點進去可看失敗的步驟與訊息。
- **發行新版本號：** 於要發行的 commit 建立標籤並推送，例如 `v2.0.0`。版本號含連字號者（如 `2.0.0-rc1`）於 Releases 以 Pre-release 標示。GHCR 映像檔、離線 tar.gz 與 Release 都由同一次建置產生，內容相同。**標籤一旦有對應的 Release 或映像檔，請勿刪除或改指向其他位置；需要重新發行時，請改用新的版本號。**
- 只使用 GitHub 內建的 `GITHUB_TOKEN`，不需要另外設定密碼或金鑰。

### 分支與標籤保護

repo 設了兩個 ruleset（Settings → Rules → Rulesets）：

| 名稱 | 保護對象 | 規則 |
| --- | --- | --- |
| `protect-main` | `main` 分支 | 不得刪除、不得強制推送；須經 Pull Request，且 `build-and-test`、`backend-tests` 兩個檢查通過方可合併。核准人數設為 0（目前由一人維護；有第二位維護者後建議改為 1） |
| `protect-release-tags` | `v*` 標籤 | 不得刪除、不得改指其他位置（得新增）。已發佈之版本與映像檔簽章因此不致遭替換 |

### 相依套件自動更新（Dependabot）

`.github/dependabot.yml` 每週檢查：基底映像檔（Python、Node，只跟同一個版本線）、GitHub Actions、前端 npm 套件（`/`）、後端 Python 套件（`/backend`，uv）。npm 與 Python 的小版本與修補版會合併成一個 Pull Request，**大版本不自動提**，要人工評估；每個 Pull Request 都要通過上面的必過檢查才能合併。

### 本手冊網站

本網站的原始檔在 repo 的 `doc_site/`（Hugo＋Hextra 主題），由 `pages.yml` 自動發佈：

- `doc_site/` 有修改並推送到 `main` 後，GitHub 會自動建置並更新網站，約 1–2 分鐘。也可以在 Actions 分頁手動執行「Deploy docs site to Pages」。
- 第一次使用前，請到 repo 的 **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。
- 本機預覽：安裝 Hugo extended（`winget install Hugo.Hugo.Extended`），clone 時加 `--recurse-submodules` 取得主題，在 `doc_site` 資料夾執行 `hugo server`，開 http://localhost:1313/Open-PETs/ 。

## 16. 疑難排解

安裝或使用時遇到的錯誤（埠被佔用、400、413、容器不健康、檢查碼對不上等）與處理方式，見[常見問題](../faq/#部署與連線)。
