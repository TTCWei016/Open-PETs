---
title: 概覽
weight: 1
---

**Open-PETs 是一套資料去識別化工具。** 它以 K-匿名化與差分隱私兩種方法保護資料，處理後模擬再識別攻擊（嘗試將資料還原至特定個人）並評估風險，最終產出可交付之資料與檢測報告。

本系統安裝於單一電腦或主機，使用者以瀏覽器操作。**所有運算均於該主機內進行，資料不會傳送至其他處。**

## 內容導覽

{{< cards >}}
  {{< card link="quickstart" title="安裝" icon="play" subtitle="初次安裝：選擇模式、以安裝工具安裝、隨時切換" >}}
  {{< card link="frontend" title="使用" icon="cursor-click" subtitle="登入後的去識別化操作與帳號管理" >}}
  {{< card link="faq" title="疑難排解" icon="question-mark-circle" subtitle="無法連線、登入失敗、上傳失敗等常見狀況" >}}
  {{< card link="deploy" title="資訊人員：完整參考" icon="server" subtitle="手動設定、更新、備份、驗證與授權" >}}
  {{< card link="api" title="系統整合：API" icon="code" subtitle="端點與呼叫範例" >}}
  {{< card link="cli" title="資訊人員：命令列" icon="terminal" subtitle="批次作業與帳號維護" >}}
{{< /cards >}}

## 兩種使用方式

同一軟體可依使用情境選擇一種模式，日後得隨時切換，資料均予保留：

| | 誰會用 | 網址 |
| --- | --- | --- |
| **本機**（預設） | 僅安裝者本人，於該電腦上使用 | `http://localhost:8080` |
| **內網** | 同一個辦公室或內網的多位使用者（內建 HTTPS） | `https://主機的IP` |

無法確定時，先選「本機」。詳細說明見[新手快速上手](quickstart/)，技術細節見[安裝教學第 8 節](deploy/#8-兩種模式本機內網)。

## 帳號

- 系統**無預設帳號**。安裝時建立第一個管理員（Admin），見[新手快速上手](quickstart/)；手動安裝見[安裝教學第 7 節](deploy/#7-啟動後建立管理員並確認)。
- 一般使用者（User）由管理員於「系統設定 → 帳號與權限管理」建立，**不開放自行註冊**。
- 權責分離：Admin 負責帳號與設定，User 執行去識別化作業。單人使用時，Admin 得於畫面右上角切換為 User 作業（處理紀錄仍記於 Admin 帳號下）；多人使用時，建議另建 User 帳號。

## 使用需求

- 使用者：Chrome、Edge 或 Firefox 的最新版本。
- 單次上傳上限為 1 GB，欄位上限為 50 個。本機 Docker 實測可處理 500 萬筆（記憶體建議 10 GB 以上）；經公開通道連線時，網頁介面以非同步任務執行，100 萬筆與 500 萬筆（K-匿名化、差分隱私各約 50～55 分鐘）實測均可完成（耗時主要取決於網路上行頻寬；網路中斷未逾 10 分鐘者，將自動重試）。
- 安裝主機：Windows 10／11＋Docker Desktop，或 Linux＋Docker Engine。

## 資料存放位置

資料均存放於 Docker 之「資料磁碟區」`open-pets-data`（容器內為 `/data`），更新或重建不影響其內容：

| 位置（容器內） | 內容 |
| --- | --- |
| `/data/.secrets.env` | 首次啟動時自動產生之金鑰（雜湊鹽值、稽核紀錄簽章金鑰、登入憑證金鑰） |
| `/data/users.db` | 帳號資料庫 |
| `/data/system.db` | 處理紀錄、系統設定、介面偏好 |
| `/data/audit.jsonl` | 稽核紀錄，附簽章，可驗證是否遭竄改 |
| `/data/logs/` | 系統日誌（`open-pets.log`） |
| `/data/tmp/` | 處理過程的暫存檔 |

- `users.db`、`system.db` 旁之 `-shm`、`-wal` 檔為資料庫運作檔，備份時應連同整個磁碟區一併保留。
- 去識別化結果、設定檔與檢測報告由使用者自瀏覽器下載，存放於使用者自己之電腦。
- 備份與還原：使用 `.\open-pets.ps1 backup`，或見[安裝教學第 11 節](deploy/#11-備份與還原)。

{{< callout type="warning" >}}
**應定期備份資料磁碟區，並列為機密保管。** 磁碟區內之鹽值遺失或變更後，新產生之雜湊結果將無法與既有資料比對；簽章金鑰變更後，既有之稽核紀錄無法再驗證。
{{< /callout >}}

## 程式碼與移轉

前端與後端原始碼都在 GitHub [`TTCWei016/Open-PETs`](https://github.com/TTCWei016/Open-PETs)（後端在 `backend/`）。日後正式上線將移至甲方之 GitHub 帳號，移轉方式見[安裝教學第 14 節](deploy/#14-移轉到甲方-github-帳號)。
