# Bookkeeping｜記帳

一個參考 Moze 記帳體驗、使用 Node.js HTTP Server 與原生 JavaScript 打造的個人記帳 Web App。

不需要前端建置流程。電腦需安裝 Node.js 22 以上版本，第一次安裝依賴後即可啟動。

> 本專案是獨立開發的學習／個人專案，與 Moze 官方沒有關係，也沒有使用 Moze 的程式碼、商標或素材。

## 功能

- **快速記帳**：支出、收入、轉帳
- **多帳戶**：現金、銀行、信用卡、電子票證、投資與其他帳戶
- **信用卡額度**：顯示目前餘額與可用額度
- **多幣種**：帳戶與交易可設定匯率，總覽與報表換算成台幣
- **分類管理**：內建餐飲、交通、日用品、購物、旅遊、薪資等分類，也可自訂
- **專案預算**：例如「日常生活」、「關西之旅」，分開追蹤每個專案花了多少
- **每月預算**：顯示已使用比例與剩餘金額
- **範本快捷**：午餐、捷運、咖啡等常用交易一鍵帶入
- **交易明細**：依月份、類型、帳戶、專案、關鍵字、標籤搜尋與篩選
- **報表分析**：分類、專案、帳戶、標籤統計，以及近六個月收支趨勢
- **資料匯出**：CSV 匯出、JSON 備份下載與匯入還原
- **深色模式**：支援手動切換並記住偏好
- **響應式介面**：手機與桌面瀏覽器都能使用
- **跨裝置共用**：部署到雲端並登入同一帳號後，裝置會自動同步資料

## 快速開始

```bash
git clone https://github.com/benson941206-beep/Bookkeeping.git
cd Bookkeeping
npm install
npm start
```

啟動後開啟：

```text
http://127.0.0.1:3000
```

第一次啟動會自動建立 `data/bookkeeping.sqlite`，並放入範例帳戶、分類、專案、範本與幾筆標示為「範例」的交易，方便先看介面。啟動時也會自動從舊版 `data/db.json` 遷移資料。可以在「帳戶 → 設定與資料」選擇：

- **還原範例資料**
- **清空交易紀錄**（保留預設帳戶、分類與專案）

## 開發

```bash
# 檔案變更時自動重新啟動（Node.js --watch）
npm run dev

# 執行 API 與資料邏輯測試
npm test
```

可以透過環境變數調整啟動設定：

```bash
PORT=8080 HOST=127.0.0.1 npm start
```

也可以指定資料檔案位置：

```bash
BOOKKEEPING_DB=/path/to/my-bookkeeping.sqlite npm start
```

## 雲端部署（GitHub + Render）

專案提供 Docker 與 Render Blueprint 設定。將程式碼推送到 GitHub 後，在 Render 建立 Blueprint 並連接此 repository，即可由 GitHub 變更觸發自動部署。Render 的 Persistent Disk 需要付費 Web Service；此 Blueprint 使用 `starter` 方案，部署前請先確認 Render 當前價格。SQLite 檔案會寫入 `/var/data/bookkeeping.sqlite`；不要將資料庫放在容器一般檔案系統。由於 SQLite 與登入工作階段都在單一服務執行個體內，請勿水平擴充多個執行個體。

第一次部署前：

1. 在目前使用的本機 APP「帳戶 → 設定與資料」下載 JSON 備份。
2. 在 Render Blueprint 建立服務，設定 `APP_USERNAME` 與 `APP_PASSWORD`。密碼至少 12 個字元；`SESSION_SECRET` 會由 Blueprint 產生。
3. 部署完成後，在三台裝置開啟 Render 提供的 HTTPS 網址，使用同一組帳密登入。
4. 在雲端 APP 匯入先前下載的 JSON 備份。確認資料正確後，之後所有裝置都會共用雲端資料，畫面最多約 15 秒更新一次。

`data/bookkeeping.sqlite` 不會放入 GitHub。Render 的 Persistent Disk 會保留 SQLite 資料，但仍應定期從 APP 下載 JSON 備份。

本機預設只監聽 `127.0.0.1`，不強制登入；若設定 `NODE_ENV=production` 或將服務綁定到非本機網路位址，啟動時會要求設定 `APP_USERNAME`、`APP_PASSWORD` 和 `SESSION_SECRET`，未設定則拒絕啟動。

## GitHub Pages（靜態預覽）

GitHub Pages workflow 會發布 `public/`，因此頁面入口是 `public/index.html`，不會再以 repository 根目錄的 README 作為首頁。推送到 `main` 後，需在 repository 的 **Settings → Pages → Build and deployment → Source** 選擇 **GitHub Actions**。GitHub Pages 只託管靜態檔案，不能執行 Node.js API 或 SQLite；要登入、記帳與同步，仍需部署後端並使用後端服務網址。

## 專案結構

```text
Bookkeeping/
├── server.js              # Node.js HTTP Server、REST API、資料驗證與持久化
├── public/
│   ├── index.html         # 單頁式介面
│   ├── styles.css         # 響應式與深色模式樣式
│   └── app.js             # 前端狀態、渲染與互動
├── test/
│   └── server.test.js     # Node.js 內建測試
├── data/
│   └── .gitkeep           # SQLite 資料庫不會提交到 Git
├── package.json
├── Dockerfile             # 雲端容器部署
├── render.yaml            # Render Blueprint
└── README.md
```

## API

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康檢查 |
| `GET` | `/api/auth/status` | 查詢登入狀態 |
| `POST` | `/api/auth/login`、`/api/auth/logout` | 登入與登出 |
| `GET` | `/api/state` | 取得帳戶、分類、專案、範本、交易與淨資產 |
| `GET` | `/api/reports?month=YYYY-MM` | 取得指定月份報表 |
| `POST` | `/api/transactions` | 新增交易 |
| `PUT` | `/api/transactions/:id` | 修改交易 |
| `DELETE` | `/api/transactions/:id` | 刪除交易 |
| `POST` / `PUT` / `DELETE` | `/api/accounts` | 管理帳戶 |
| `POST` / `PUT` / `DELETE` | `/api/categories` | 管理分類 |
| `POST` / `PUT` / `DELETE` | `/api/projects` | 管理專案 |
| `POST` / `PUT` / `DELETE` | `/api/templates` | 管理範本 |
| `PUT` | `/api/settings` | 更新每月預算 |
| `GET` | `/api/export.csv` | 匯出 CSV |
| `GET` | `/api/export.json` | 下載 JSON 備份 |
| `POST` | `/api/import.json` | 匯入 JSON 備份 |
| `POST` | `/api/reset` | 還原範例或清空交易 |

新增支出範例：

```bash
curl -X POST http://127.0.0.1:3000/api/transactions \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "expense",
    "date": "2026-12-16",
    "amount": 180,
    "accountId": "acc_cash",
    "categoryId": "cat_food",
    "projectId": "project_daily",
    "merchant": "午餐",
    "tags": ["外食"]
  }'
```

## 資料與安全

- 資料預設儲存在本機 `data/bookkeeping.sqlite`
- SQLite 資料庫與舊版 `data/db.json` 已加入 `.gitignore`，不會被提交到 GitHub
- 可使用 `APP_USERNAME`、`APP_PASSWORD` 與 `SESSION_SECRET` 啟用共用帳號登入
- 本機預設只監聽 `127.0.0.1`；公開部署需使用 HTTPS，並保護好帳號密碼與 `SESSION_SECRET`
- 建議定期使用「下載 JSON 備份」保存資料

## 後續可以擴充

- 個別使用者與多人帳本權限
- SQLite / PostgreSQL 資料庫
- 週期性收支與分期付款
- 信用卡帳單日、繳款提醒與紅利回饋
- 電子發票載具匯入
- 圖表套件與更完整的比較報表
- PWA 離線使用與手機主畫面安裝
- CSV 匯入與批次編輯
