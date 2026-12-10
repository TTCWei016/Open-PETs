# 需求文件：首次登入強制變更密碼

| 項目 | 內容 |
|---|---|
| 文件狀態 | 已實作（後端、前端、CLI、測試與文件同步均隨同一分支提交；本文件為功能規格） |
| 適用版本 | 首個包含本功能之版本（v2.0.1 之後；版號於發版時填入） |
| 基底版本 | `TTCWei016/Open-PETs` main（v2.0.1） |
| 緣起 | 115.11.30 審查意見第 5 項：詢問系統是否具備首次登入強制變更密碼。經查證 v2.0.1 無此機制，指南已如實載明並以作業要求替代，另開本功能需求。 |

## 1. 背景與現況

v2.0.1 之帳號機制如下（`backend/app/governance/auth.py`、`backend/app/api/auth_router.py`、`backend/app/api/users_router.py`）：

- `users` 資料表僅有 `username`、`password_hash`、`role`、`is_active`、`failed_login_count`、`login_first_failed_at`、`login_locked_until`、`created_at`、`demoted_at`、`user_id`，**無「須變更密碼」旗標**。
- 管理員以 `POST /users` 建立帳號、以 `POST /users/{帳號}/reset-password` 重設密碼，新密碼由管理員指定並以其他管道告知使用者；使用者於首次登入後是否變更，完全取決於作業紀律（指南檢核表 B3）。
- 自助變更密碼端點為 `PATCH /auth/password`（前端「個人設定」觸發），須帶目前密碼，已檢查密碼規則與「新密碼不得與目前密碼相同」。
- 前端 `src/i18n.ts` 已有未被引用之字串 `status_must_change_pwd`（「待變更密碼」），可作為畫面文案起點。

## 2. 目標與非目標

### 2.1 目標

1. 由管理員建立或重設密碼之帳號，於使用者**首次成功登入後，在變更密碼前不得使用任何其他功能**。
2. 既有資料庫升級後行為不變（既有帳號不被強制）。
3. 管理員於使用者清單可辨識「待變更密碼」之帳號。
4. 強制變更之發生與完成均留存稽核紀錄。
5. 不破壞既有 CLI 與 API 介接；需要免強制者（如服務帳號）有明確、可稽核之選項。

### 2.2 非目標

- 不實作密碼定期到期、密碼歷史（不得重複使用過去 N 組密碼）。本功能僅比對「目前密碼」，與既有 `PATCH /auth/password` 規則一致。
- 不新增「全域關閉強制變更」之環境變數：該旗標屬防線本身，交由部署設定調整等同允許被調成形同虛設（與登入鎖定參數不開放調整之既有原則一致）。個別帳號之例外以建立／重設時的明示參數處理（見 4.2）。
- 管理員之密碼不由他人重設（既有規則不變），故「重設」路徑不產生管理員待變更狀態；以 API 建立之管理員帳號則適用強制變更。

## 3. 設計決策

| 決策 | 內容 | 理由 |
|---|---|---|
| 旗標存放 | `users.must_change_password INTEGER NOT NULL DEFAULT 0` | 與 `is_active` 同型；既有列預設 0，升級後不強制。 |
| 判斷時機 | 每次請求由資料庫重讀旗標，**不寫入 JWT** | 與角色、啟用狀態之既有做法一致；管理員重設後，使用者手上尚有效之 access token 亦立即受限。 |
| 閘門位置 | 於 `get_current_user` 內檢查；另提供 `get_current_user_allow_pending` 供 `PATCH /auth/password` 使用 | 所有需登入之端點（處理端點、系統端點、`/users` 管理端點、`require_role`）皆經 `get_current_user`，單一處攔截可避免日後新增端點漏掛。 |
| 被擋之回應 | HTTP 403、錯誤碼 `ERR_PASSWORD_CHANGE_REQUIRED` | 身分已確認但規則不允許；與 `ERR_FORBIDDEN`（角色不足）區分，整合方與前端可據以導向。 |
| 不受閘門影響之端點 | `POST /auth/login`、`POST /auth/refresh`、`POST /auth/logout`、`PATCH /auth/password`、公開端點（如 `GET /settings`、`GET /`） | 登入、換發與登出以 token 本身表明身分，不經 `get_current_user`；換發須維持，否則前端在 access token 過期後無法完成強制變更。 |
| 清除時機 | `PATCH /auth/password` 成功之同一筆 `UPDATE` 內清除旗標 | 密碼更新與旗標清除同一交易，不會出現「密碼已換但仍被強制」之中間狀態。 |
| 新密碼規則 | 沿用既有：長度下限、複雜度、不得與目前密碼相同 | 不另立規則，避免兩套標準。 |
| 登入回應 | `/auth/login` 與 `/auth/refresh` 回應新增 `must_change_password`（布林） | 前端無須先試打其他端點即可導向強制變更畫面；重新整理頁面（接續登入）時亦由換發回應得知。 |

## 4. 功能規格

### 4.1 資料模型與遷移

- `users` 新增欄位 `must_change_password INTEGER NOT NULL DEFAULT 0`。
- `AuthManager._init_db()` 沿用既有「偵測缺欄位再 `ALTER TABLE ADD COLUMN`」做法（同 `demoted_at`、`user_id`），**冪等**，可重複執行。
- 既有帳號升級後值為 0（不強制）；不提供「升級時對全部既有帳號強制」之選項，需要時由管理員逐一重設密碼。

### 4.2 帳號建立與重設

| 操作 | 預設 | 說明 |
|---|---|---|
| `POST /users` | 設為須變更 | 請求主體新增選填欄位 `must_change_password`（布林，預設 `true`）。 |
| `POST /users/{帳號}/reset-password` | 設為須變更 | 同上，選填欄位預設 `true`；重設仍一併解除登入失敗鎖定並作廢該帳號所有 refresh token。 |
| `AuthManager.create_user()`／`reset_password()` | **不強制**（參數預設 `False`） | 函式層預設維持舊行為，僅由 API 路由與明確要求者傳入 `True`；避免既有呼叫端（CLI、測試、內部程式）行為被默默改變。 |

明示 `must_change_password: false` 者須寫入稽核紀錄（見 4.6），使例外可被事後查核。

### 4.3 登入與閘門

1. `POST /auth/login` 成功時照常簽發 token，回應多一個 `must_change_password`。
2. 旗標為真之帳號，持有效 access token 呼叫任何經 `get_current_user` 之端點（含處理端點、`/users`、`/settings` 之寫入、處理紀錄、偏好設定等）一律回：

   ```json
   {"error_code": "ERR_PASSWORD_CHANGE_REQUIRED", "message": "首次登入或密碼經管理員重設，須先變更密碼後才能使用其他功能。"}
   ```

   HTTP 狀態碼 403。
3. `PATCH /auth/password` 不受閘門影響，其餘行為與既有相同（須帶目前密碼、驗證失敗計入登入鎖定、成功後保留本次登入之 refresh token 並作廢其他）。

### 4.4 變更完成

`PATCH /auth/password` 成功後：密碼雜湊更新、旗標清零（同一筆 `UPDATE`），其後之請求恢復正常，無須重新登入。

### 4.5 使用者清單

`GET /users` 每筆帳號新增 `must_change_password`（布林）。前端帳號管理表格於狀態欄顯示「待變更密碼」徽章（沿用 `status_must_change_pwd`），與「鎖定中」「停用」並列。

### 4.6 稽核紀錄

稽核日誌（`audit.log_operation`）新增或擴充如下，**不含任何密碼內容**：

| 事件 | operation／status | params |
|---|---|---|
| 管理員建立帳號 | `create_user`／`success`（既有） | 新增 `must_change_password: true／false` |
| 管理員重設密碼 | `reset_password`／`success`（既有） | 新增 `must_change_password: true／false` |
| 待變更帳號登入成功 | `login`／`success`（既有） | 新增 `must_change_password: true`（旗標為假時不加欄位，維持既有紀錄形狀） |
| 強制變更完成 | `change_password`／`success`（既有） | 新增 `forced: true`（僅在清除旗標時） |

被閘門擋下之每次請求**不逐筆寫入稽核日誌**：該狀態下前端之背景輪詢可能短時間產生大量紀錄而沖淡稽核價值；待變更狀態之起訖已由上列事件完整界定。

### 4.7 前端

- 登入成功且 `must_change_password` 為真，或接續登入（重新整理）之換發回應為真：進入**強制變更密碼畫面**，不載入工作區、不呼叫其他端點。畫面欄位：目前密碼、新密碼、確認新密碼；沿用既有密碼強度檢查（`utils/passwordStrength.ts`）；提供「登出」按鈕。
- 變更成功後清除前端待變更狀態並進入原本之登入後畫面（Admin 進系統管理、User 進作業流程）。
- 任一請求收到 `ERR_PASSWORD_CHANGE_REQUIRED`（例如管理員於使用者已登入期間重設其密碼）：同樣導向強制變更畫面。
- 中英文字串均補齊（`src/i18n.ts`）。
- 管理員於網頁「帳號與權限管理」建立帳號、重設密碼時，一律採預設（強制變更）；網頁不提供略過選項，略過僅限 API 明示 `must_change_password: false`，以免日常操作誤關。

## 5. 相容性評估

### 5.1 CLI

| 指令 | 影響 | 處理 |
|---|---|---|
| `python -m app.cli.main create-user`（`app/cli/main.py`） | 無預設行為變更：維持不強制。 | 新增選用旗標 `--require-password-change`，供需要者使用；腳本（如 `scenarios/check_access_control.py`、部署腳本）不須修改。 |
| `openpets_server.py create-admin` | 無影響：首位管理員之密碼由其本人在終端機輸入，不強制。 | 不變。 |
| `openpets_server.py` 建立管理員後之「是否建立一般使用者」 | 帳號通常交付他人使用。 | 預設要求首次登入變更（Y／n 詢問，可回答 n）。 |
| `openpets_server.py reset-password` | 操作者設定之密碼由操作者知悉。 | 預設要求下次登入變更（Y／n 詢問，可回答 n）。 |
| 其餘 CLI 指令（`k-anonymity`、`dp`、`report` 等） | 不經 `get_current_user`（CLI 直接呼叫引擎）。 | 無影響。 |
| 離開代碼 | 新錯誤碼為 HTTP 403 類，CLI 對應離開代碼 9（既有）。 | `app/core/errors.py` 登記，離開代碼不新增。 |

### 5.2 API 介接（指南第六節）

| 情境 | 影響 | 因應 |
|---|---|---|
| 以 `POST /users` 建立帳號後，由外部系統以該帳號直接呼叫處理端點 | **不相容變更**：新帳號預設被閘門擋下，回 403 `ERR_PASSWORD_CHANGE_REQUIRED`。 | (a) 作業流程先以 `PATCH /auth/password` 變更密碼；或 (b) 建立時明示 `"must_change_password": false`（服務帳號，稽核留痕）。 |
| 外部系統持有既有帳號憑證 | 無影響（既有帳號旗標為 0）。 | 管理員重設其密碼後，旗標為真，須同上因應。 |
| 解析登入回應之用戶端 | 僅新增欄位，不移除、不更名。 | 未知欄位應被忽略；JSON 解析器通常無影響。 |
| 解析 `GET /users` 之用戶端 | 僅新增欄位 `must_change_password`。 | 同上。 |
| 錯誤處理 | 新增錯誤碼 `ERR_PASSWORD_CHANGE_REQUIRED`（403）。 | 以 `error_code` 判讀者可依此導向變更密碼流程；僅依狀態碼 403 判讀者會將其視為權限不足，建議改依 `error_code`。 |
| OpenAPI／`/docs` | 自動反映新增欄位。 | 無須手動調整。 |

## 6. 測試計畫

**後端單元（`tests/unit/test_force_password_change.py`）**

- 全新資料庫：欄位存在、預設 0。
- 舊版資料庫（無此欄位之 `users` 表）升級：欄位補上、既有帳號為 0、重複初始化不報錯。
- `create_user(..., must_change_password=True)`、`reset_password(..., must_change_password=True)` 設旗標；預設不設。
- `change_password` 成功清旗標；失敗（舊密碼錯、新密碼相同、不合規則）不清。
- `list_users`／`get_user` 帶 `must_change_password`。

**後端整合（`tests/api/test_api_force_password_change.py`）**

- 管理員建立帳號 → 新帳號登入回應 `must_change_password: true`；呼叫 `/users`、處理端點、`/settings` 寫入等皆回 403 與 `ERR_PASSWORD_CHANGE_REQUIRED`。
- 待變更狀態下：`/auth/refresh`、`/auth/logout`、`PATCH /auth/password` 可用。
- 變更成功後：不須重新登入即可使用其他端點；`must_change_password` 為假。
- 新密碼與目前密碼相同、不合規則：回 400，旗標不清。
- 管理員重設密碼 → 旗標為真；已登入之舊 access token 立即被擋。
- `must_change_password: false` 明示者不被擋，稽核紀錄留痕。
- `GET /users` 含旗標；稽核紀錄含各事件欄位且不含密碼。
- 既有帳號（旗標 0）行為不變（既有測試套件全數通過）。

**CLI／容器指令**：`create-user --require-password-change` 設旗標；預設不設；`openpets_server.py` 兩個互動指令之詢問與預設。

**前端**：`memberAuthApi` 之登入／換發解析 `must_change_password`；`normalizeMemberAccount` 解析旗標；強制變更畫面之渲染、驗證、送出、登出（Vitest + Testing Library）；收到 `ERR_PASSWORD_CHANGE_REQUIRED` 之導向。

## 7. 文件同步

- `README.md`、`backend/README.md`、`doc_site/content/docs/{api,cli,deploy,faq,quickstart}`：與帳號、密碼相關處補述強制變更機制，並註明適用版本。
- 交付套件《PETs 通用型開源工具操作及部署指南》第五節現載「系統不提供強制變更」，須於實作隨版本發布時改為註明「自○○版起提供」；該 Word 檔不在本倉庫，由文件維護者另行更新。

## 8. 風險與取捨

- **API 介接預設不相容**：以 4.2 之明示參數與 5.2 之因應處理；於發版說明列為需注意事項。
- **管理員重設自己人帳號後之作業中斷**：被重設者既有 refresh token 已於重設時作廢，須重新登入並變更密碼，屬預期行為。
- **不逐筆記錄被擋請求**：取捨見 4.6；若稽核方日後要求，可於閘門處加上節流後之紀錄。
