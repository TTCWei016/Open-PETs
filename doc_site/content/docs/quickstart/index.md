---
title: 新手快速上手
weight: 2
---

本頁說明從零開始安裝 Open-PETs 的完整流程，無須具備程式背景，約需 15～30 分鐘。各步驟均列示操作內容與預期結果。

{{< callout type="info" >}}
安裝所需之映像檔版本編號為 **`2.1.0`**（不含開頭之 v）。下列指令已包含此編號，依序執行即可。
{{< /callout >}}

## 名詞說明

| 詞 | 意思 |
| --- | --- |
| **Docker Desktop** | 容器執行環境，使電腦得以執行已封裝之軟體；Open-PETs 透過其執行。 |
| **PowerShell** | Windows 內建之命令列介面。於開始功能表搜尋「PowerShell」即可開啟。 |
| **IP 位址** | 電腦於網路上之位址，格式如 `192.168.1.20`；其他使用者依此位址連線至主機。 |
| **HTTPS／憑證** | 對傳輸資料加密，網址以 `https://` 開頭；憑證供瀏覽器確認網站身分。 |

## 第 1 步：評估使用方式

本步驟僅供評估，無須於此操作；實際之模式選擇，於第 4 步由安裝工具詢問。

```mermaid
flowchart TD
    A([開始]) --> B{僅在這台電腦上<br/>由單一使用者使用？}
    B -- 是 --> L[選「本機」]
    B -- 否，有其他使用者 --> C{使用者皆在同一個<br/>辦公室或公司內網？}
    C -- 是 --> N[選「內網」]
    C -- 否，有外部使用者 --> O[本系統不提供對網際網路開放的模式<br/>請洽資訊人員評估]
```

| | 本機 | 內網 |
| --- | --- | --- |
| 適用對象 | 僅安裝者本人 | 同一辦公室、同一內網的多位使用者 |
| 網址 | `http://localhost:8080` | `https://192.168.1.20`（主機的 IP） |
| 使用者端作業 | 不適用 | 每台電腦首次連線前，須執行「信任憑證」（約 2 分鐘） |
| 難度 | ★ | ★★ |

{{< callout type="info" >}}
**無法確定時，建議選擇「本機」。** 日後可以單一指令改為內網，帳號與資料均予保留。

如需提供貴單位外部人員使用，涉及網域、憑證與對外開放之資安責任，請洽貴單位資訊人員另行評估。
{{< /callout >}}

## 第 2 步：安裝 Docker Desktop

### 2.1　確認下載版本

Docker 官方下載頁依處理器架構提供不同版本。本系統目前僅提供 x86_64（AMD64）映像檔，安裝主機之處理器須為 AMD64（Intel 與 AMD 處理器均屬之）。

**步驟一：確認處理器架構**

| 作業系統 | 確認方式 | 結果 |
| --- | --- | --- |
| Windows | 於「設定 → 系統 → 關於」之「裝置規格」查看「系統類型」；或於 PowerShell 執行 `$env:PROCESSOR_ARCHITECTURE` | 顯示「x64 型處理器」或 `AMD64`：適用。顯示「ARM 型處理器」或 `ARM64`：不適用 |
| Linux | 執行 `uname -m` | 顯示 `x86_64`：適用。顯示 `aarch64`：不適用 |

**步驟二：選擇下載項目**

| Docker 下載頁項目 | 適用情形 | 本系統 |
| --- | --- | --- |
| Download for Windows – AMD64 | Intel 或 AMD 處理器之 Windows 電腦 | 適用 |
| Download for Windows – ARM64 | Snapdragon 等 ARM 處理器之 Windows 電腦 | 不適用 |
| Download for Mac（Apple Silicon、Intel Chip） | Mac 電腦 | 不適用（安裝主機須為 Windows 或 Linux） |
| Download for Linux | Linux 主機 | 處理器為 x86_64 者適用；Linux 主機建議安裝 Docker Engine，見本頁「Linux 環境補充」 |

{{< callout type="warning" >}}
**ARM 處理器之電腦**（例如 Windows on ARM）目前無對應之映像檔。此類電腦或可模擬執行 AMD64 映像，惟效能與穩定度未經驗證，不列入支援。建議改用 AMD64 主機，或洽貴單位資訊人員。
{{< /callout >}}

### 2.2　安裝並選擇組態

至 https://www.docker.com/products/docker-desktop/ 下載安裝程式。安裝程式之 Configuration 畫面各選項說明如下：

| 選項 | 說明 | 建議 |
| --- | --- | --- |
| Per-user installation | 僅為目前使用者安裝，無須系統管理員權限 | 採用（預設） |
| All-users installation | 為所有使用者安裝，須輸入系統管理員密碼；亦可由安裝程式一併啟用 Windows 之「Virtual Machine Platform」功能 | 依 2.3 之情形選用 |
| WSL 2 | 以 WSL 2 作為執行後端 | 採用 |
| Hyper-V、Docker VMM (Beta) | 其他執行後端 | 不採用 |
| Allow Windows Containers | 啟用 Windows 容器，須 All-users 安裝 | 不勾選（Open-PETs 使用 Linux 容器） |
| Add shortcut to desktop | 建立桌面捷徑 | 依需要勾選 |

### 2.3　安裝失敗：Virtual Machine Platform 未啟用

安裝程式顯示「Installation failed. One prerequisite is not fulfilled」，且說明 Windows 功能「Virtual Machine Platform」未啟用時，擇一處理：

1. 以系統管理員身分開啟 PowerShell，執行 `wsl --install`，重新開機後再次執行安裝程式。
2. 重新執行安裝程式，選擇「All-users installation」（須系統管理員密碼），由安裝程式啟用該功能。

### 2.4　完成安裝

1. 安裝完成後須**重新開機**，再開啟 Docker Desktop。
2. 等候視窗左下角顯示綠色之 **Engine running**（開機後約需一至兩分鐘）。

亦可使用 Windows 內建之 winget 安裝（取代 2.2），完成後同樣須重新開機：

```powershell
winget install -e --id Docker.DockerDesktop
```

Docker Desktop 就緒後，可用下列指令確認：

```powershell
docker version
docker compose version
```

{{< callout type="warning" >}}
電腦若限制自行安裝軟體，應由貴單位資訊人員代為安裝。Docker Desktop 對個人與小型單位免費，規模較大之組織須購買授權，**建議事先洽詢貴單位資訊人員確認**。
{{< /callout >}}

## 第 3 步：下載安裝工具

Open-PETs 提供安裝工具 `open-pets.ps1`，以問答方式完成安裝與模式切換，無須手動修改設定檔。

{{< callout type="warning" >}}
**安裝資料夾不得與既有安裝重複。** 下列範例使用 `C:\open-pets-app`，路徑應換成實際使用之資料夾；資料夾不存在時，指令將自動建立（須具寫入權限），無須事先自行建立。若本機先前已安裝（資料夾為 `C:\open-pets`），不得使用同一資料夾，以免覆蓋既有金鑰。
{{< /callout >}}

{{< tabs >}}
{{< tab name="Windows（PowerShell）" >}}
開啟 PowerShell，**逐行**貼上並按 Enter 執行：

```powershell
New-Item -ItemType Directory -Force C:\open-pets-app | Out-Null
cd C:\open-pets-app
$v = '2.1.0'
Invoke-WebRequest -UseBasicParsing "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/open-pets.ps1" -OutFile open-pets.ps1
Unblock-File .\open-pets.ps1
```

**路徑應改為實際使用之資料夾：** `C:\open-pets-app` 僅為範例，請換成實際存放安裝工具之資料夾路徑；後續指令中之 `C:\open-pets-app` 須一併換成同一路徑。

**預期結果：** 無錯誤訊息，資料夾內出現 `open-pets.ps1`（以 `dir` 確認）。
{{< /tab >}}
{{< tab name="Linux（bash）" >}}
```bash
mkdir -p ~/open-pets-app && cd ~/open-pets-app
v=2.1.0
curl -fsSLO "https://github.com/TTCWei016/Open-PETs/releases/download/v$v/open-pets.sh"
chmod +x open-pets.sh
```

`~/open-pets-app` 同為範例，應換成實際使用之資料夾路徑。後續指令中之 `.\open-pets.ps1` 須改為 `./open-pets.sh`，`-Hosts` 等參數改為 `--hosts`。
{{< /tab >}}
{{< /tabs >}}

**出現「已停用指令碼執行，所以無法載入…」時：** 此為 Windows 之 PowerShell 執行原則限制，可擇一處理。

1. 每次以下列方式執行指令（僅對該次執行有效，不變更系統設定）：

```powershell
powershell -ExecutionPolicy Bypass -File .\open-pets.ps1 setup
```

2. 於 Windows「設定 → 系統 → 進階」之 PowerShell 設定中，允許執行本機指令碼（選項名稱依 Windows 版本而異）。此為系統層級設定，變更前應確認符合貴單位之資訊安全規範。

**無網路環境：** 使用「離線交付包」：將整個資料夾複製至主機，並於該資料夾開啟 PowerShell（方式見第 4 步）。資料夾內已含安裝工具與映像檔，無須下載，可直接進行第 4 步。

## 第 4 步：安裝

**於安裝資料夾開啟 PowerShell：** 擇一方式。

- 以檔案總管開啟安裝資料夾，於網址列輸入 `powershell` 後按 Enter。
- 於資料夾空白處按住 Shift 並按右鍵，選擇「在此處開啟 PowerShell 視窗」（Windows 11 為「在終端機中開啟」）。
- 於任一 PowerShell 視窗以 `cd` 切換至該資料夾，例如 `cd C:\open-pets-app`。

於安裝資料夾之 PowerShell 執行：

```powershell
.\open-pets.ps1 setup
```

工具將逐題詢問，請依畫面提示回答。首次執行須下載映像檔，約需數分鐘。

### 選擇「本機」（僅安裝者本人使用）

| 工具提問 | 回答 |
| --- | --- |
| 要怎麼使用 | 輸入 `1`，按 Enter |
| 要安裝哪一版（有提問時才需回答） | 輸入 `2.1.0` |
| 要開始安裝嗎 | 輸入 `Y` |
| 建立管理員：帳號、密碼 | 帳號建議使用 Email。密碼至少 12 個字元，須包含大寫、小寫、數字、符號（輸入時畫面不顯示字元，此為正常現象），並再輸入一次確認 |
| 是否建立一般使用者 | 資料處理應使用一般使用者（User）帳號。按 Enter 即建立（密碼規則同上，帳號須與管理員不同）；輸入 `n` 則略過。建立時會再詢問該使用者首次登入後是否須先變更密碼，直接按 Enter 即要求 |

**預期結果：**

```text
  [完成] 系統已經就緒

== 怎麼開啟
  在這台電腦的瀏覽器開：http://localhost:8080
```

以 Chrome 或 Edge 開啟 **http://localhost:8080**，使用剛建立的帳號登入。登入後的操作見[前端操作說明](../frontend/)。

{{< callout type="info" >}}
**以管理員登入時僅顯示「系統管理大廳」，此為預期行為**：管理員負責帳號與設定，不直接處理資料。處理資料應改以一般使用者（User）帳號登入；單人使用時，亦可於管理員畫面右上角選擇「**切換為 User 作業**」，處理紀錄仍記於 Admin 帳號下。
{{< /callout >}}

{{< callout type="info" >}}
若工具顯示「8080 埠已被佔用，改用 8081」，網址請改為 `http://localhost:8081`。工具最後的「怎麼開啟」區段會列出正確網址。
{{< /callout >}}

### 選擇「內網」（同一辦公室的多位使用者共用）

**開始前請確認：**
- 主機須**持續開機**，並與其他使用者位於**同一內網**。
- 主機之 **IP 位址宜固定**（請貴單位資訊人員於路由器設定「DHCP 保留」）；IP 位址變動時，其他使用者將無法連線。

**1. 安裝。** 執行 `.\open-pets.ps1 setup`：

| 工具提問 | 回答 |
| --- | --- |
| 要怎麼使用 | 輸入 `2` |
| 網址（使用者以哪個網址連線） | 工具列出偵測到之 IP，**按 Enter 即採用第一個**，或輸入指定之位址（例如 `192.168.1.20`）。若另有主機名稱，以逗號接續於後：`192.168.1.20,pets-server` |
| 要開始安裝嗎、建立管理員 | 同「本機」 |

**2. 開放防火牆。** 工具結束時列出一行 `New-NetFirewallRule ...`。請以系統管理員身分另開 PowerShell（於開始功能表搜尋 PowerShell → 按右鍵 → 以系統管理員身分執行），貼上並執行該指令。指令如下（443 埠；若工具改用其他埠，例如 8443，以工具所列指令為準）：

```powershell
New-NetFirewallRule -DisplayName "Open-PETs HTTPS 443" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow
```

**3. 產生憑證與使用者說明檔。**

```powershell
.\open-pets.ps1 export-ca
```

**預期結果：**

```text
  [完成] 已匯出憑證：C:\open-pets-app\open-pets-ca.crt
  [完成] 已產生使用者說明檔：C:\open-pets-app\open-pets-user-guide.txt
```

**4. 將兩個檔案提供給使用者**（可透過隨身碟、內部檔案伺服器或 Email）：`open-pets-ca.crt` 與 `open-pets-user-guide.txt`。說明檔內已列出網址與步驟。

**5. 各使用者端執行一次「信任憑證」。** 憑證由組織內部簽發，瀏覽器預設不予信任，故顯示警告；信任後即不再顯示。步驟依說明檔進行，摘要如下：

1. 將 `open-pets-ca.crt` 存至本機。
2. 以系統管理員身分開啟 PowerShell，執行 `certutil -addstore -f Root open-pets-ca.crt`。
3. 完全關閉瀏覽器後重新開啟。
4. 於網址列輸入 **`https://192.168.1.20`**（請替換為實際網址），出現鎖頭圖示即完成。

{{< callout type="warning" >}}
- **網址必須以 `https://` 開頭。** 僅輸入 IP 時，瀏覽器改用未開放之 `http://`，頁面持續載入，最後顯示「回應時間過長」。
- **網址須替換為實際使用之網址**，即第 4 步「網址」提問所填入之內容；不確定時，於安裝資料夾執行 `.\open-pets.ps1 status` 查詢。
- 使用者端無系統管理員權限時，應由貴單位資訊人員以群組原則將 `open-pets-ca.crt` 一次佈署至所有電腦。
- 安裝憑證前，建議核對說明檔中的 SHA-256 指紋（連按兩下 `open-pets-ca.crt` →「詳細資料」→「指紋」），確認一致後方安裝，以防檔案遭替換。
{{< /callout >}}

## 第 5 步：切換模式

**以單一指令切換模式，資料不致遺失**（帳號、處理紀錄、稽核紀錄、金鑰均存放於 Docker 的「資料磁碟區」）。

```powershell
.\open-pets.ps1 mode local      # 切到本機
.\open-pets.ps1 mode lan        # 切到內網
```

工具先說明切換後之影響，輸入 `Y` 後方執行；新模式需要網址而未提供時，工具將詢問。切換完成後，以 `.\open-pets.ps1 status` 確認。

| 切換 | 結果 | 需執行的作業 |
| --- | --- | --- |
| 本機 → 內網 | 其他使用者可透過 `https://內網IP` 連線 | 開放防火牆；執行 `export-ca` 並將檔案提供予使用者；使用者端信任憑證 |
| 內網 → 本機 | 其他使用者**立即無法連線**，僅本機可使用 | 事先通知使用者。日後切回內網時沿用原憑證，使用者無須重新信任 |

**先前以 `online` 設定安裝的資料夾（`.env` 設有 `OPEN_PETS_MODE=online`）：** 工具會提示改用 `.\open-pets.ps1 mode lan -Hosts 內網IP`（或 `mode local`），資料不會遺失；若直接以 `OPEN_PETS_MODE=online` 啟動映像檔，亦會被拒絕，並顯示修正方式。

**網址或 IP 變動時**（例如更換網路）：

```powershell
.\open-pets.ps1 mode lan -Hosts 新IP,舊IP
.\open-pets.ps1 export-ca
```

新舊 IP 均列入，切換回原網路時仍可使用。根憑證不會改變，使用者無須重新信任。

## Linux 環境補充

本手冊之指令以 Windows 為主，於 Linux 之差異如下。

| 項目 | Linux 作法 |
| --- | --- |
| 安裝 Docker | 依 Docker 官方文件安裝 Docker Engine 與 Compose 外掛，以 `docker version`、`docker compose version` 確認。一般使用者須屬於 `docker` 群組（`sudo usermod -aG docker $USER`，重新登入後生效） |
| 安裝工具 | 使用 `open-pets.sh`；首次須 `chmod +x open-pets.sh`。指令參數以 `--hosts` 取代 `-Hosts`（見第 3 步） |
| 內網防火牆 | 以系統管理員權限開放 443 埠，例如 ufw：`sudo ufw allow 443/tcp`；firewalld：`sudo firewall-cmd --permanent --add-port=443/tcp` 後執行 `sudo firewall-cmd --reload` |
| 查詢主機 IP | `hostname -I` |
| 使用者端信任憑證 | 系統憑證庫：Debian／Ubuntu 將 `open-pets-ca.crt` 複製至 `/usr/local/share/ca-certificates/` 後執行 `sudo update-ca-certificates`；RHEL 系列複製至 `/etc/pki/ca-trust/source/anchors/` 後執行 `sudo update-ca-trust`。Chrome、Chromium 與 Firefox 另須於瀏覽器之憑證管理匯入該憑證 |

## Linux 環境補充

本手冊之指令以 Windows 為主，於 Linux 之差異如下。

| 項目 | Linux 作法 |
| --- | --- |
| 安裝 Docker | 依 Docker 官方文件安裝 Docker Engine 與 Compose 外掛，以 `docker version`、`docker compose version` 確認。一般使用者須屬於 `docker` 群組（`sudo usermod -aG docker $USER`，重新登入後生效） |
| 安裝工具 | 使用 `open-pets.sh`；首次須 `chmod +x open-pets.sh`。指令參數以 `--hosts` 取代 `-Hosts`（見第 3 步） |
| 內網防火牆 | 以系統管理員權限開放 443 埠，例如 ufw：`sudo ufw allow 443/tcp`；firewalld：`sudo firewall-cmd --permanent --add-port=443/tcp` 後執行 `sudo firewall-cmd --reload` |
| 查詢主機 IP | `hostname -I` |
| 使用者端信任憑證 | 系統憑證庫：Debian／Ubuntu 將 `open-pets-ca.crt` 複製至 `/usr/local/share/ca-certificates/` 後執行 `sudo update-ca-certificates`；RHEL 系列複製至 `/etc/pki/ca-trust/source/anchors/` 後執行 `sudo update-ca-trust`。Chrome、Chromium 與 Firefox 另須於瀏覽器之憑證管理匯入該憑證 |

## 日常指令

均於安裝資料夾的 PowerShell 執行（Linux 請將 `.\open-pets.ps1` 改為 `./open-pets.sh`）。

| 需求 | 指令 |
| --- | --- |
| 查看目前的模式、狀態、網址 | `.\open-pets.ps1 status` |
| 暫時停止（資料保留） | `.\open-pets.ps1 stop` |
| 重新啟動 | `.\open-pets.ps1 start` |
| 建立管理員 | `.\open-pets.ps1 create-admin` |
| 管理員忘記密碼 | `.\open-pets.ps1 reset-password` |
| 一般使用者忘記密碼 | 由管理員登入網頁，至「系統設定 → 帳號與權限管理」重設；該使用者下次登入時須先變更密碼 |
| 備份（建議定期執行） | `.\open-pets.ps1 backup`（備份存放於 `backups` 資料夾，內含帳號與金鑰，須列為機密保管） |
| 更新至新的版本號 | `.\open-pets.ps1 update 新版本號`（更新前自動備份） |
| 產生憑證與使用者說明檔（內網） | `.\open-pets.ps1 export-ca` |
| 查看錯誤原因 | `.\open-pets.ps1 logs` |
| 查看全部指令 | `.\open-pets.ps1 help` |

## 疑難排解

| 現象 | 原因 | 處理方式 |
| --- | --- | --- |
| 「已停用指令碼執行」 | Windows 安全設定 | 指令改為 `powershell -ExecutionPolicy Bypass -File .\open-pets.ps1 指令`（見第 3 步） |
| 「Docker 沒有在執行」 | Docker Desktop 未開啟，或尚未就緒 | 開啟 Docker Desktop，待顯示綠色 Engine running 後重新執行 |
| 「找不到 Docker」 | 尚未安裝 | 回到第 2 步 |
| 「下載映像檔失敗」 | 無法連線網路，或編號輸入錯誤 | 確認網路連線；編號填入 `2.1.0`（不含開頭的 v） |
| 瀏覽器無法開啟網址 | 埠已變更，或系統尚未就緒 | 執行 `.\open-pets.ps1 status` 查詢正確網址 |
| 登入頁沒有可選的帳號 | 尚未建立管理員 | 執行 `.\open-pets.ps1 create-admin` |
| 登入失敗次數過多而被鎖定 | 180 秒內失敗 5 次會鎖定 15 分鐘 | 等待 15 分鐘，或由管理員重設密碼 |
| 工具執行到一半中止 | 執行過程被中斷 | 重新執行同一指令，工具將接續進行，不重複建立 |
| （內網）瀏覽器顯示「您的連線不是私人連線」 | 該電腦尚未信任憑證 | 依第 4 步「內網」的第 5 點執行一次 |
| （內網）頁面持續載入，最後顯示 `ERR_CONNECTION_TIMED_OUT` | **網址未以 `https://` 開頭**；或防火牆未開放、主機未開機、使用者端與主機不在同一網路（行動熱點常隔離連線裝置） | 先確認輸入的是 `https://主機IP`。仍無法連線時，於使用者端 PowerShell 執行 `Test-NetConnection 主機IP -Port 443`，應顯示 `TcpTestSucceeded : True`；顯示 `False` 表示網路不通 |
| （內網）更換網路後無法連線 | 主機 IP 已變動，設定仍指向舊 IP | 以 `ipconfig` 查詢新 IP，再執行上方「網址或 IP 變動時」的兩行指令 |
| （內網）出現 `ERR_SSL_PROTOCOL_ERROR` 或憑證名稱不符 | 輸入的網址不在設定的清單內 | 執行 `.\open-pets.ps1 mode lan -Hosts 網址1,網址2`（列入所有會使用的網址），再執行 `export-ca` |
| （內網）工具顯示「443 埠已被佔用，HTTPS 改用 8443」 | 這台電腦的 443 埠已被其他程式使用 | 非錯誤。網址須加上埠號：`https://主機IP:8443`，防火牆亦須開放 8443 |
| 工具顯示已有名為「open-pets」的容器 | 這台電腦先前已安裝過 | 非錯誤，工具自動避開，既有容器不受影響 |

其他問題請見[常見問題](../faq/)。需資訊人員協助時，請提供 `.\open-pets.ps1 logs` 的最後數行輸出。

---

**後續閱讀：** [前端操作說明](../frontend/)（登入後的去識別化操作）、[安裝教學（完整參考）](../deploy/)（供資訊人員：手動設定、備份驗證、授權）、[常見問題](../faq/)。
