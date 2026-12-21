# 參與開發

本文件說明如何在本機建置、測試 Open-PETs，以及專案的 CI 與發佈流程。使用與部署請見[線上手冊](https://ttcwei016.github.io/Open-PETs/)。

## 本機開發

前端（React＋TypeScript＋Vite）在倉庫根目錄，後端（FastAPI）在 `backend/`。

```bash
npm ci                # 前端相依套件
npm run dev           # 前端開發伺服器
npm test              # 前端單元測試（vitest）
npm run build         # 型別檢查並打包
cd backend && uv sync --locked --group test && uv run pytest -q   # 後端測試
```

- 後端分層、環境建置與部署設定見 [`backend/README.md`](backend/README.md)。
- 逐項功能手動測試見 [`backend/docs/manual_test/README.md`](backend/docs/manual_test/README.md)。
- 三種實務情境測試（醫療、金融、交通）見 [`backend/scenarios/README.md`](backend/scenarios/README.md)。
- 自行建置映像檔見 [`docker/REBUILD.md`](docker/REBUILD.md)。

## CI 與發佈

`.github/workflows/`：

| 檔案 | 作用 |
|---|---|
| `ci.yml` | 前後端測試 |
| `docker-image.yml` | 推 `v*` 標籤時建置映像檔、掃描、簽章，並產生離線包與 Release |
| `pages.yml` | 發佈手冊網站（原始檔在 `doc_site/`） |

## 第三方元件

新增或更新第三方元件時，授權檢核與 SBOM 更新步驟見 [`sbom/LICENSE_SBOM_PROCESS.md`](sbom/LICENSE_SBOM_PROCESS.md)。

## 回報問題

一般問題請開 Issue；資安問題請依 [`SECURITY.md`](SECURITY.md) 通報，勿公開張貼。
