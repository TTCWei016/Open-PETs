---
title: API 使用說明
weight: 5
---

Open-PETs 的處理引擎提供 HTTP API。可使用 curl、Python 或其他程式語言呼叫，把去識別化整合進自己的系統。API 的帳號和網頁畫面共用同一套。

## 連線位址與互動文件

| 名稱 | 說明 |
| --- | --- |
| API 位址 | `http://<主機>:8080/api/v1`（前端與後端在同一個容器、同一個埠） |
| 互動文件（Swagger UI） | `http://<主機>:8080/docs` |
| API 規格檔（OpenAPI） | `http://<主機>:8080/openapi.json` |
| 連線範圍 | 容器預設只綁本機（`127.0.0.1`）。同一個內網的其他電腦用內網模式（內建 HTTPS）連入，見[安裝教學第 9 節](../deploy/#9-開放給其他電腦內網) |

- `<主機>` 是部署主機的名稱或 IP；在部署主機本機呼叫時用 `localhost`。對外以 HTTPS 提供時，改用對外網址，例如 `https://pets.example.com/api/v1`。
- **互動文件 `/docs`：** 會列出所有端點與欄位。用法：
    1. 依下方「登入與憑證」取得 access_token。
    2. 按右上角 **Authorize**，貼上 access_token。
    3. 在任一端點按 **Try it out** → **Execute** 就能直接試打。
- `openapi.json` 可以匯入 Postman、Insomnia 等工具。

![API 互動文件](api-swagger.png)

## 登入與憑證

**1. 登入：** `POST /auth/login`

```http
POST /api/v1/auth/login
Content-Type: application/json

{"username": "帳號", "password": "密碼"}
```

回應：

```json
{
  "access_token": "eyJhbGci…",
  "refresh_token": "O7Wy…",
  "token_type": "bearer",
  "expires_in": 900,
  "username": "user@example.com",
  "role": "user",
  "message": "登入成功。"
}
```

**2. 登入成功後，後續每個請求皆須於標頭（Header）帶入存取憑證（access_token）：**

```http
Authorization: Bearer <access_token>
```

**憑證規則：**

| 名稱 | 規則 |
| --- | --- |
| access_token | 有效 15 分鐘（`expires_in = 900` 秒）。沒帶或過期時回 401；帳號刪除後，即使重建同名帳號，舊憑證仍回 401。 |
| refresh_token | 有效 7 天，每個只能用一次。 |
| 換發憑證 | `POST /auth/refresh`，body 帶 `{"refresh_token": "…"}`，回傳一組新的憑證，舊的 refresh_token 隨即作廢。 |
| 登出 | `POST /auth/logout`，body 帶 `{"refresh_token": "…"}`，作廢該 refresh_token。已發出的 access_token 會在到期前持續有效。 |
| 變更密碼 | `PATCH /auth/password`，body 帶 `{"current_password", "new_password", "refresh_token"}`。保留帶來的這組登入，其他登入一律作廢。 |
| 登入失敗鎖定 | 180 秒內累計失敗 5 次，鎖定 15 分鐘。鎖定期間與密碼錯誤相同，都回 401。 |
| 首次登入強制變更密碼 | 由管理員建立帳號（`POST /users`）或重設密碼（`POST /users/{帳號}/reset-password`）後，該帳號登入回應的 `must_change_password` 為 `true`；變更密碼前，除 `POST /auth/refresh`、`POST /auth/logout`、`PATCH /auth/password` 外，所有需登入的端點一律回 403（`error_code` 為 `ERR_PASSWORD_CHANGE_REQUIRED`）。以 `PATCH /auth/password` 變更成功後即解除，不須重新登入。建立或重設時可明示 `"must_change_password": false` 略過（例如供系統介接的服務帳號），此選擇會記入稽核紀錄。既有帳號升級後不受影響。適用版本：v2.0.1 之後的版本；v2.0.1 及更早版本沒有此機制。 |

## 端點總覽

所有路徑的前綴都是 `/api/v1`。

| 分類 | 方法與路徑 | 用途 | 權限 |
| --- | --- | --- | --- |
| 認證 | `POST /auth/login` | 登入 | 公開 |
| 認證 | `POST /auth/refresh` | 換發憑證 | 公開（需 refresh_token） |
| 認證 | `POST /auth/logout` | 登出 | 公開（需 refresh_token） |
| 認證 | `PATCH /auth/password` | 變更自己的密碼 | 登入 |
| 帳號管理 | `GET /users` | 帳號清單（含失敗次數、鎖定時間與 `must_change_password` 待變更狀態） | Admin |
| 帳號管理 | `POST /users` | 建立帳號 `{username, password, role, must_change_password?}`（`must_change_password` 預設 `true`） | Admin |
| 帳號管理 | `PATCH /users/{帳號}/role` | 變更角色（把 Admin 降級時需帶 `current_password`） | Admin |
| 帳號管理 | `POST /users/{帳號}/reset-password` | 重設密碼並解除鎖定 `{new_password, must_change_password?}`（`must_change_password` 預設 `true`） | Admin |
| 帳號管理 | `PATCH /users/{帳號}/active` | 啟用或停用 `{is_active}` | Admin |
| 帳號管理 | `DELETE /users/{帳號}` | 刪除帳號 | Admin |
| 設定 | `GET /settings` | 閒置登出時間、密碼長度下限 | 公開 |
| 設定 | `PUT /settings` | 設定閒置登出時間 `{session_timeout_minutes}`（1～1440） | Admin |
| 設定 | `GET`／`PUT /preferences` | 介面偏好（主題、語系、字體大小） | 登入 |
| 去識別化 | `POST /preprocess` | 資料前處理，回傳處理後檔案 | 登入 |
| 去識別化 | `POST /preprocess/hash-preview` | 雜湊預覽（最多 20 個值） | 登入 |
| 去識別化 | `POST /k-anonymity` | K-匿名化，回傳處理後檔案 | 登入 |
| 去識別化 | `POST /dp` | 差分隱私，回傳處理後檔案 | 登入 |
| 風險評估 | `POST /risk/k-anonymity` | 三攻擊風險評估（K-匿名化），回傳 JSON | 登入 |
| 風險評估 | `POST /risk/dp` | 三攻擊風險評估（差分隱私），回傳 JSON | 登入 |
| 風險評估 | `POST /risk/cap` | CAP 前後對比，回傳 JSON | 登入 |
| 報告 | `POST /report` | 由風險報告 JSON 產生 PDF | 登入 |
| 處理紀錄 | `GET /history` | 查詢處理紀錄（Admin 可加 `?all=1` 看所有人） | 登入 |
| 處理紀錄 | `POST /history` | 儲存處理紀錄（需帶處理時取得的 `runId`） | 登入 |
| 處理紀錄 | `GET /history/{id}/verify` | 驗證紀錄簽章 | 本人或 Admin |
| 運算 | `POST /runs/{handle}/cancel` | 取消自己正在執行的運算 | 登入 |
| 非同步任務 | `POST /jobs/{kind}` | 提交長運算，立刻回 202 與 `job_id`（kind：`preprocess`、`k-anonymity`、`dp`、`risk-k-anonymity`、`risk-dp`、`risk-cap`） | 登入 |
| 非同步任務 | `GET /jobs/{id}` | 輪詢狀態（`queued`／`running`／`done`／`failed`／`cancelled`） | 本人 |
| 非同步任務 | `GET /jobs/{id}/result` | 下載結果，支援 HTTP `Range` 分段 | 本人 |
| 非同步任務 | `DELETE /jobs/{id}` | 取消並釋放 | 本人 |
| 分塊上傳 | `POST /uploads`、`PUT /uploads/{id}/chunks/{n}`、`POST /uploads/{id}/complete` | 大檔分塊上傳，供任務引用 | 登入 |

## 呼叫範例：K-匿名化

去識別化端點都用 `multipart/form-data` 上傳兩個欄位：

| 欄位 | 內容 |
| --- | --- |
| `file` | 資料檔：CSV、Excel、JSON 或 JSONL |
| `config` | 統合設定檔（JSON 或 YAML），對應區塊要設 `"enabled": true`。K-匿名化需要 `k_anonymity` 區塊。 |

所有參數均寫於設定檔中，無其他表單欄位。雜湊用的鹽值只從伺服器端的設定讀取（環境變數，或第一次啟動自動產生的 `/data/.secrets.env`），不得由呼叫端指定。範例資料與統合設定檔置於交付套件之 `04_系統設定檔`：`範例資料.csv`、`config_範例_JSON統合版.json`。

### curl（命令提示字元）

以下範例在部署主機上執行；從其他電腦呼叫時，把 `localhost` 換成主機名稱或 IP。

```bat
REM 1. 登入，取得 access_token
curl -X POST http://localhost:8080/api/v1/auth/login ^
  -H "Content-Type: application/json" ^
  -d "{\"username\":\"帳號\",\"password\":\"密碼\"}"

REM 2. 上傳資料與設定檔（把 <access_token> 換成上一步取得的值）
curl -X POST http://localhost:8080/api/v1/k-anonymity ^
  -H "Authorization: Bearer <access_token>" ^
  -F "file=@C:\data\範例資料.csv" ^
  -F "config=@C:\data\config_範例_JSON統合版.json" ^
  -D headers.txt -o anonymized.csv
```

{{< callout type="info" >}}
在 PowerShell 中，`curl` 是另一個指令的別名，請改用 `curl.exe`，並將行尾之 `^` 換為反引號 `` ` ``。
{{< /callout >}}

### Python

```python
import json
import requests

BASE = "http://localhost:8080/api/v1"

# 1. 登入
r = requests.post(f"{BASE}/auth/login", json={"username": "帳號", "password": "密碼"})
r.raise_for_status()
headers = {"Authorization": f"Bearer {r.json()['access_token']}"}

# 2. K-匿名化：上傳資料檔與設定檔
with open("範例資料.csv", "rb") as data, open("config_範例_JSON統合版.json", "rb") as cfg:
    r = requests.post(f"{BASE}/k-anonymity", headers=headers,
                      files={"file": data, "config": cfg})
if r.status_code != 200:
    err = r.json()
    raise SystemExit(f"{r.status_code} {err['error_code']}: {err['message']}")

with open("anonymized.csv", "wb") as out:
    out.write(r.content)
report = json.loads(r.headers["X-Quality-Report"])
print("k 通過：", report["k_passed"], "抑制率：", round(report["suppression_rate_percent"], 1), "%")
print("執行編號：", r.headers["X-Run-Id"])
```

### 回應

| 部分 | 內容 |
| --- | --- |
| 主體 | 處理後的檔案，格式與上傳時相同。檔名為 `anonymized_<原檔名>`（見 `Content-Disposition` 標頭）。 |
| `X-Quality-Report` 標頭 | 品質報告 JSON：`is_valid`、`k_passed`、`l_passed`、`t_passed`、`l_checked`、`t_checked`、`output_empty`、`suppression_rate_percent`、`message`、`recommendations` 等。中文以 `\uXXXX` 編碼。`l_checked`、`t_checked` 為 `false` 表示設定檔沒有要求該項檢測，這時 `l_passed`、`t_passed` 的 `true` 只是預設值，不代表通過。`output_empty` 為 `true` 表示輸入有資料、輸出卻是 0 筆，`is_valid` 一律為 `false`。 |
| `X-Run-Id` 標頭 | 本次執行編號。用 `POST /history` 儲存處理紀錄時要帶上它；它在 24 小時內有效，且只能用一次。 |

實際回應標頭節錄：

```http
HTTP/1.1 200 OK
content-type: text/csv; charset=utf-8
content-disposition: attachment; filename="anonymized_sample_2k.csv"
x-quality-report: {"is_valid": true, "k_passed": true, "l_passed": true, "t_passed": true, "suppression_rate_percent": 7.69, …}
x-run-id: 9b17990e9bcb4e848a88c6d29c9eba68
```

## 其他處理端點

| 端點 | 上傳欄位 | 回應 |
| --- | --- | --- |
| `POST /preprocess` | `file`、`config`（`preprocess` 區塊） | 處理後檔案 `preprocessed_<原檔名>` |
| `POST /dp` | `file`、`config`（`differential_privacy` 區塊） | 處理後檔案 `dp_<原檔名>`；預算報告在 `X-Budget-Report` 標頭 |
| `POST /risk/k-anonymity` | `original`、`config`（`risk_attacks` ＋ `k_anonymity`） | JSON：`singling_out_risk`、`linkability_risk`、`inference_risk` 等。v2.1.4 起，原始資料會先依同一套泛化規則換算再比對，分數可能高於先前版本，兩者不宜直接比較 |
| `POST /risk/dp` | `original`、`config`（`risk_attacks` ＋ `differential_privacy`） | JSON，格式同上 |
| `POST /risk/cap` | `original`、`processed`、`config`（`risk_cap`） | JSON：CAP 前後對比 |
| `POST /report` | JSON body：`{"task_id", "attack_report", "cap_report"}`（兩份報告至少給一份） | PDF 檔 |

- 想取消一次運算時，可以在請求加上 `X-Client-Run-Id` 標頭（一組 UUID），之後呼叫 `POST /runs/{handle}/cancel` 取消，被取消的請求會回 499。
- 每次成功的處理請求都會回傳 `X-Run-Id` 標頭。

### 資料前處理的設定補充

- **`drop_column`（刪除整欄）：** 動作沒有參數，輸出裡不再有這一欄。同一欄在 `drop_column` 之後不能再排任何動作（含再刪一次），否則回 `422`（`ERR_PREPROCESS_COLUMN_NOT_FOUND`）。差分隱私與 K-匿名化都不負責判斷哪些是直接識別欄位，請用這個動作或 `hash` 先處理。
- **`shuffle_rows`（隨機重排列順序，選用）：** 寫於 `preprocess` 區塊內，值為 `true` 時，於所有欄位動作完成後隨機重排列順序，不可重現；未填則不重排。啟用時 `columns` 得為空（僅重排）。保留原始列順序時，輸出之每一列可能被對應回原始資料之同一列。

```json
"preprocess": {
  "enabled": true,
  "columns": [
    { "column": "姓名", "actions": [{ "action": "drop_column", "params": {} }] }
  ],
  "shuffle_rows": true
}
```

## 非同步任務與分塊上傳

經 cloudflared 等公開通道連線時，單一請求等候後端回應逾約 100 秒，即遭中斷（524）。長運算（資料前處理、K-匿名化、差分隱私、三項風險評估）因此另提供一組非同步端點，將「上傳→運算→下載」拆分為多個短請求。
網頁介面於 `GET /settings` 回報 `async_jobs: true` 時預設採用。同步端點（前述 `/k-anonymity` 等）維持不變，直接呼叫之行為不受影響。

流程如下：

1. （大檔）分塊上傳：`POST /uploads`，內容為 `{"size": 位元組數, "filename": "…"}`，回應 `upload_id` 與 `chunk_bytes`；依序送出 `PUT /uploads/{upload_id}/chunks/{n}`（`n` 自 0 起算，本文為原始位元組，單塊不得超過 `chunk_bytes`，得重送）；最後送出 `POST /uploads/{upload_id}/complete`，內容為 `{"total_chunks": N}`。
2. 提交：`POST /jobs/{kind}`，表單欄位與同名之同步端點相同（資料檔 `file`／`original`／`processed`、設定檔 `config`）；資料檔亦可改以字串欄位 `<欄位>_upload_id` 引用前一步已完成之上傳。請求標頭 `X-Client-Run-Id`（一組 UUID）將作為 `job_id`；同一帳號重送相同編號時，回傳既有任務，不重複建立。回應 202。
3. 輪詢：`GET /jobs/{job_id}`，回應 `state`、`queue_position`（排隊時）、`elapsed_seconds`；`failed` 時附 `error`（`http_status`、`error_code`、`message`，格式與同步端點之錯誤相同）；`done` 時附 `result_size` 與 `run_id`（儲存處理紀錄時使用）。
4. 下載：`GET /jobs/{job_id}/result`，得以 `Range: bytes=a-b` 分段下載（回應 206 與 `Content-Range`），回應標頭與同步端點相同（`X-Quality-Report`、`X-Budget-Report`、`Content-Disposition`、`X-Run-Id`）。
5. 釋放：`DELETE /jobs/{job_id}`（進行中之任務將先予取消）。

```bash
# 提交（小檔直接帶 file）
curl -X POST http://127.0.0.1:8000/api/v1/jobs/k-anonymity   -H "Authorization: Bearer <access_token>" -H "X-Client-Run-Id: 0123456789abcdef0123456789abcdef"   -F "file=@data.csv" -F "config=@config.json"
# 輪詢
curl -H "Authorization: Bearer <access_token>" http://127.0.0.1:8000/api/v1/jobs/0123456789abcdef0123456789abcdef
# 分段下載第一段（前 32 MB）
curl -H "Authorization: Bearer <access_token>" -H "Range: bytes=0-33554431" -o part0   http://127.0.0.1:8000/api/v1/jobs/0123456789abcdef0123456789abcdef/result
```

注意事項：

- **僅存放於記憶體，不寫入磁碟**（維持「資料僅於處理期間使用」）：容器重啟，或因記憶體不足遭系統終止時，進行中之任務與結果將全數消失，輪詢將得到 404（`ERR_JOB_NOT_FOUND`），須重新提交。
- 完成之任務保留 10 分鐘（每次下載將順延），結果完整下載後約 1 分鐘釋放。
- 任務僅建立者之帳號可見，其他帳號一律回應 404。每位使用者同時進行之任務至多 2 個，全域至多 4 個；暫存記憶體總額預設為 2048 MB。超過時回應 429（`ERR_BUSY`）。
- 上限與分塊大小得以環境變數調整：`OPEN_PETS_ASYNC_MEMORY_MB`、`OPEN_PETS_JOB_RETENTION_MINUTES`、`OPEN_PETS_ASYNC_MAX_QUEUE`、`OPEN_PETS_ASYNC_MAX_JOBS_PER_USER`、`OPEN_PETS_ASYNC_CHUNK_MB`（見 `backend/.env.example`）。網路速度較慢時，得調降分塊大小。
- 實測（經暫時之 cloudflared 通道，上行約 6 Mbps）：單次上傳 150 MB（耗時 202 秒）與下載 200 MB（耗時 266 秒）均可完成，上傳與下載之傳輸時間不計入 100 秒；惟單次上傳 250 MB 將使通道連線中斷，故大型檔案應採分塊上傳。

## 錯誤格式與限制

錯誤一律回傳 JSON。`recommendations` 只在系統有建議時才會出現：

```json
{
  "error_code": "ERR_CONFIG_BLOCK_REQUIRED",
  "message": "K-匿名化需要設定檔的 K-匿名化（k_anonymity）區塊，但設定檔沒有這個區塊。請補上區塊內容並把 enabled 設為 true。"
}
```

| 狀態碼 | 常見原因 |
| --- | --- |
| 400 | 參數、設定檔或資料內容有誤 |
| 401 | 沒帶登入憑證、憑證過期，或帳號密碼錯誤（`ERR_UNAUTHORIZED`） |
| 403 | 權限不足（例如 User 呼叫帳號管理端點）；或帳號須先變更密碼（`ERR_PASSWORD_CHANGE_REQUIRED`，見上方「首次登入強制變更密碼」）。程式判讀請依 `error_code`，不要只看狀態碼 |
| 404 | 找不到資源；非同步任務不存在、已過期、非建立者本人，或因伺服器重啟而消失（`ERR_JOB_NOT_FOUND`） |
| 409 | 資料已存在（例如帳號重複）；非同步任務尚未完成即取用結果（`ERR_JOB_NOT_READY`） |
| 413 | 上傳超過上限（預設 1 GB，`OPEN_PETS_MAX_UPLOAD_MB`） |
| 415 | 不支援的檔案或設定檔格式 |
| 422 | 設定檔缺少區塊或與資料不符、抑制比例超過上限 |
| 429 | 非同步任務之佇列或暫存記憶體已滿（`ERR_BUSY`），請稍後再試 |
| 499 | 運算已被取消 |
| 502／504 | 內網模式經 HTTPS 代理連線時，代理無法轉送至應用程式容器（容器未啟動或尚未就緒）；容器本身不會回應這兩個狀態 |
| 503 | 未設定登入金鑰（`OPEN_PETS_JWT_SECRET`）。容器首次啟動時自動產生，僅於手動設為空值或遭覆蓋時出現；見[安裝教學第 8 節](../deploy/#8-兩種模式本機內網) |

**其他限制：**

- 後端一次只執行一個運算，其他請求會排隊等候。
- 處理紀錄單筆上限 256 KB。
- 雜湊預覽一次最多 20 個值，每個值最多 256 個字元。
