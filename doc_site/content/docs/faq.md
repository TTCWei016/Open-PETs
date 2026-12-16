---
title: 常見問題
weight: 7
---

## 使用時

| 狀況 | 處理方式 |
| --- | --- |
| 忘記密碼，或帳號被鎖住 | 由管理員於「系統設定 → 帳號與權限管理」重設密碼，鎖定一併解除；重設後該帳號下次登入時須先變更密碼。**管理員本人**忘記密碼時，見下方「部署與連線」。 |
| 登入後只出現「請先變更密碼」畫面 | 帳號由管理員建立或重設密碼後，首次登入須先變更密碼：輸入管理員提供的目前密碼，設定與其不同、符合密碼規則的新密碼，即可使用系統。管理員於帳號清單可看到「待變更密碼」狀態。適用版本：v2.0.1 之後的版本；v2.0.1 及更早版本沒有此機制。 |
| 登入失敗次數過多 | 180 秒內失敗 5 次即鎖定 15 分鐘，期間密碼正確亦無法登入。可待鎖定期滿，或請管理員重設密碼。 |
| 作業中途遭登出 | 閒置超過管理員設定之時間即自動登出，重新登入即可；登出時清除工作區與已上傳之檔案。 |
| 以管理員登入後，未見「新增去識別化任務」 | 管理員負責帳號與設定，不直接處理資料。可於畫面右上角選擇「**切換為 User 作業**」處理資料，處理紀錄仍記於 Admin 帳號下。多人使用時，建議由管理員另建一般使用者（User）帳號。 |
| 上傳失敗 | 確認檔案為 CSV 或 Excel，大小不超過 1 GB，欄位不超過 50 個。CSV 之中文內容亂碼時，系統自動轉換 Big5 等編碼。 |
| 按「下一步」無反應 | 尚有必填設定未完成，畫面右下角將說明原因（例：差分隱私之 ε 加總超過預算上限，或 K-匿名化之 l 設得大於 K）。 |
| 差分隱私結果顯示「不具差分隱私保證」 | 輸出中有欄位未加噪（含原樣輸出，以及僅經雜湊等確定性轉換者）。差分隱私保證的對象是整份輸出；依組合定理，只要有一個欄位未加噪，整份輸出即不具保證。請回 Step 2 將該欄位啟用加噪，或於前處理刪除該欄位。若確需保留，請由機關自行評估，並注意報告中的 ε 僅就已加噪欄位而言。 |
| 重新整理頁面後資料消失 | 重新整理（F5）將中斷運算並清空工作區，此為設計：資料僅存放於瀏覽器記憶體，不另行儲存。請由 Step 1 重新上傳；通常仍維持登入，若遭登出請重新登入。運算中或已上傳資料時，按 F5 或關閉分頁前，瀏覽器會先詢問。 |
| 運算時間過長或出現逾時 | ε 值甚小且採用含 δ 之模式時，運算時間較長。後端一次僅執行一項運算，其他請求須排隊等候。請等候數分鐘後再操作，勿連續重複點按。資料量大時運算亦較久：100 萬筆之 Step 4 約需 1～3 分鐘，500 萬筆之 K-匿名化約 6 分鐘、差分隱私約 20 分鐘（本機實測，詳見下兩列）。 |
| 畫面顯示「後端處理時間過長，連線已中斷」 | 經公開通道（例如 cloudflared 之臨時網址）連線時，單一請求等候後端回應逾約 100 秒即遭通道中斷，並非資料錯誤。新版網頁介面已改採「非同步任務」（上傳→排隊→運算→下載，各請求均甚短），一般不再發生；若仍出現，通常為後端版本較舊或連線品質不佳。後端多半仍會完成運算，請等候數分鐘後按「重新計算」。多人同時處理大型資料時須排隊，畫面將顯示「排隊中（第 N 位）」。 |
| 500 萬筆資料所需環境 | 本機 Docker 直接連線時，Docker 可用記憶體建議 10 GB 以上（實測峰值約 7 GiB，8 GB 餘裕有限），CPU 核心數越多越快。實測（16 核）：K-匿名化 Step 4 約 5.5 分鐘、差分隱私約 20 分鐘；差分隱私於 Step 2 僅指定 1 個敏感欄位，可節省約一半之風險評估時間。 |

## 部署與連線

發生問題時，先執行 `.\open-pets.ps1 status`（Linux：`./open-pets.sh status`）。該指令顯示目前之模式、容器是否正常及正確之網址。

### 安裝與工具

| 現象 | 原因與處理方式 |
| --- | --- |
| 「因為這個系統上已停用指令碼執行」 | Windows 預設限制下載之指令檔直接執行。改用 `powershell -ExecutionPolicy Bypass -File .\open-pets.ps1 setup`（僅對該次有效，不變更系統設定）。 |
| 「Docker 沒有在執行」，或 `error during connect`、`failed to connect to the docker API` | Docker Desktop 未開啟，或尚未就緒。開啟 Docker Desktop，待左下角顯示 Engine running，並以 `docker version` 確認顯示 Server 版本後重試。 |
| 工具顯示「這台電腦上已經有一個叫 open-pets 的容器…新的會改叫…」 | 非錯誤。本機先前已安裝，工具已自動避開，既有安裝不受影響。以 `status` 查詢新的網址與埠。 |
| 工具顯示「8080 埠已經有別的程式在用，改用 8081」 | 非錯誤。網址改用工具列出之新埠，例如 `http://localhost:8081`。手動安裝時，將 `.env` 之 `OPEN_PETS_PORT` 改為 8081 後執行 `docker compose up -d`（`port is already allocated` 亦為此原因；指令見[安裝教學：修改 `.env` 的指令](../deploy/#修改-env-的指令)）。 |
| 登入頁沒有帳號可用 | 尚未建立管理員。執行 `.\open-pets.ps1 create-admin`（手動安裝：`docker exec -it open-pets python /opt/openpets/openpets_server.py create-admin`），見[安裝教學第 7 節](../deploy/#7-啟動後建立管理員並確認)。 |
| 忘記管理員密碼，或管理員被鎖住 | 在主機執行 `.\open-pets.ps1 reset-password`（手動安裝：`docker exec -it open-pets python /opt/openpets/openpets_server.py reset-password`），鎖定一併解除。 |
| 容器持續處於 `starting`、`unhealthy` 狀態，或啟動後立即結束 | 先查看日誌：`.\open-pets.ps1 logs`（手動：`docker logs --tail 100 open-pets`）。常見原因：`OPEN_PETS_MODE` 設為 `local`、`offline`（等同 `local`）、`lan` 以外之值（**不支援 `online`**，容器會說明要改用 `lan` 或 `local`）；內網模式之 `OPEN_PETS_ALLOWED_HOSTS` 設定有誤。啟動後約 40 秒內顯示 `starting` 為正常現象。 |
| `docker compose` 回報 `required variable ... is missing a value` | 內網模式未設定 `OPEN_PETS_ALLOWED_HOSTS`。以 `mode lan -Hosts 網址` 帶入，或依[安裝教學 9-1](../deploy/#9-1-先決定使用者輸入的網址) 之指令於 `.env` 補上。 |
| `Conflict. The container name ... is already in use` | 於安裝資料夾執行 `docker compose down`（資料位於磁碟區，不致遺失），再執行 `docker compose up -d`。**不得加上 `-v`**，否則資料將一併刪除。 |
| 更換版本後資料消失 | 資料位於磁碟區 `open-pets-data`，更換映像檔不影響其內容。請確認 `docker-compose.yml` 之專案名稱（`name:`）未被更動，並以 `docker volume ls` 確認磁碟區仍存在。 |
| 欲還原為上一個模式 | 切換可逆，資料不致遺失：`.\open-pets.ps1 mode 上一個模式`（local／lan）。由內網切回本機後再切換回內網，憑證沿用，使用者無須重新信任。 |

### 內網連線（使用者無法連線）

| 現象 | 原因與處理方式 |
| --- | --- |
| 頁面持續載入，最後顯示 `ERR_CONNECTION_TIMED_OUT`（回應時間過長） | **最常見：網址未以 `https://` 開頭。** 僅輸入 IP 時，瀏覽器改用未開放之 `http://`。請輸入完整之 `https://主機IP`。<br>仍無法連線時，於使用者電腦執行 `Test-NetConnection 主機IP -Port 443`，應顯示 `TcpTestSucceeded : True`。`False` 表示網路不通，可能原因為主機防火牆未開放 443（若已變更 `OPEN_PETS_HTTPS_PORT`，須開放該埠）、主機未開機、`open-pets-proxy-1` 容器未執行（以 `docker ps` 確認），或使用者之電腦不在同一網路（**行動熱點、訪客網路常隔離裝置**，彼此無法連線）。 |
| `ERR_CONNECTION_REFUSED` | 同上；多為防火牆未開放，或 HTTPS 容器未執行。 |
| 「您的連線不是私人連線」（`ERR_CERT_AUTHORITY_INVALID`） | 該電腦尚未信任內網之根憑證。於主機執行 `.\open-pets.ps1 export-ca`，將 `open-pets-ca.crt` 與說明檔提供給使用者，依說明安裝為「受信任的根憑證授權單位」，再重新開啟瀏覽器。手動做法見[安裝教學 9-4](../deploy/#9-4-讓使用者電腦信任根憑證)。 |
| `ERR_SSL_PROTOCOL_ERROR`、憑證名稱不符，或連線被重設 | 使用者輸入之網址未列於 `.env` 之 `OPEN_PETS_ALLOWED_HOSTS`。執行 `.\open-pets.ps1 mode lan -Hosts 網址1,網址2`（列入所有會使用的網址）。清單含多個 IP 時，使用者實際使用之 IP 應置於最前。手動寫入 `.env` 的指令見[安裝教學 9-1](../deploy/#9-1-先決定使用者輸入的網址)。 |
| 400 Invalid host header | 同上：使用者輸入之網址未列於 `OPEN_PETS_ALLOWED_HOSTS`，補列後重新套用，指令見[安裝教學 9-1](../deploy/#9-1-先決定使用者輸入的網址)，完整說明見[安裝教學第 9 節](../deploy/#9-開放給其他電腦內網)。 |
| **更換網路**（例如由手機熱點換到貴單位網路）後，原可連線之網址無法連線 | 主機之 IP 已變動，設定與憑證仍指向舊 IP。以 `ipconfig` 查詢新 IP，執行 `.\open-pets.ps1 mode lan -Hosts 新IP,舊IP`。根憑證不會改變，使用者無須重新信任；再執行 `export-ca`，使說明檔更新為新網址。 |
| 工具顯示「443 埠已經有別的程式在用，HTTPS 改用 8443」 | 非錯誤。使用者之網址須加上埠號：`https://主機IP:8443`，防火牆亦須開放 8443。 |
| 切換模式後使用者無法連線 | 切換至「本機」後，僅本機可使用。以 `status` 查看目前模式；切回內網後須開放防火牆並執行 `export-ca`，見[新手快速上手](../quickstart/)。 |
| 主機重裝或換新後，所有使用者又出現憑證警告 | `caddy-data` 磁碟區（含根憑證之私鑰）未保留，Caddy 已產生新的根憑證。請還原 `caddy-data` 之備份，或重新執行 `export-ca` 並由使用者重新信任。 |

### 上傳與內網的 HTTPS 代理

| 現象 | 原因與處理方式 |
| --- | --- |
| 上傳時出現 413 | 資料超過上限（預設 1 GB，`OPEN_PETS_MAX_UPLOAD_MB`）。資料經「資料預先處理」（例如雜湊）後會比原始檔更大，原始檔未超過 1 GB 仍可能發生。請依操作及部署指南第八節於 `.env` 調高 `OPEN_PETS_MAX_UPLOAD_MB`（建議 2048）後執行 `docker compose up -d`；CAP 等須同時暫存兩份資料的步驟若出現「伺服器暫存空間不足」，再一併調高 `OPEN_PETS_ASYNC_MEMORY_MB`（建議 4096；2.1.1 及更早之 `docker-compose.yml` 未傳入此變數，須於 `environment` 區段加入 `OPEN_PETS_ASYNC_MEMORY_MB: 4096`，2.1.2 起寫在 `.env` 即生效）。前端的 1 GB 只限制 Step1 選取的原始檔。 |
| 內網模式出現 502 或 504 | 內網的 HTTPS 代理（容器名稱以 `-proxy-1` 結尾）無法轉送至應用程式容器。確認 `docker ps` 中 `open-pets` 為 `healthy`，於主機執行 `curl http://127.0.0.1:8080/api/v1/status`，再以 `.\open-pets.ps1 logs` 與 `docker logs <代理容器名稱>` 查看原因。 |

### 下載與驗證

| 現象 | 原因與處理方式 |
| --- | --- |
| `cosign` 指令找不到 | 無須安裝。改用 Docker 執行，指令見[安裝教學第 12 節](../deploy/#12-驗證映像檔來源)。 |
| `sha256sum -c` 顯示 FAILED，或 `docker load` 回報檔案損毀 | 檔案下載或複製不完整，請重新取得。檢查碼須與 `SHA256SUMS.txt`（以另一管道取得）一致，且檔名不得更改。 |
| `docker pull` 回報 `denied` 或 `unauthorized` | 套件為私有。請以具 GitHub `read:packages` 權限之帳號登入：`docker login ghcr.io -u <GitHub 帳號>`。 |
