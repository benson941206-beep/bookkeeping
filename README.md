# Bookkeeping｜記帳

一個參考 Moze 記帳體驗、使用 Node.js HTTP Server 與原生 JavaScript 打造的個人記帳 Web App。

不需要前端建置流程。電腦需安裝 Node.js 22 以上版本，第一次安裝依賴後即可啟動。

> 本專案是獨立開發的學習／個人專案，與 Moze 官方沒有關係，也沒有使用 Moze 的程式碼、商標或素材。

## 功能

- **快速記帳**：支出、收入、轉帳，並可用內建加減乘除鍵盤計算金額
- **多帳戶**：現金、銀行、信用卡、電子票證、投資與其他帳戶；初始餘額建立後鎖定，可調整目前餘額
- **信用卡額度**：顯示目前餘額與可用額度
- **多幣種**：帳戶與交易可設定匯率，總覽與報表換算成台幣
- **分類管理**：內建餐飲、交通、日用品、購物、旅遊、薪資等分類，也可自訂
- **專案預算**：設定專案起訖日期、每週／每月／每年重複週期，並依專案期間追蹤支出
- **每月預算**：顯示已使用比例與剩餘金額
- **快速操作**：在帳戶頁以方格入口管理帳戶、專案、分類、資料匯入匯出與偏好設定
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

本機 Node.js API 第一次啟動會自動建立 `data/bookkeeping.sqlite`，並放入範例資料；啟動時也會自動從舊版 `data/db.json` 遷移。GitHub Pages 上的正式前端使用 Firebase，需依「雲端同步」章節設定 Firebase 網頁設定後才能登入與存取資料。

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

## 雲端同步（Firebase Spark 免費方案）

GitHub Pages 只負責提供網頁；登入由 Firebase Authentication 處理，帳本資料存放在 Cloud Firestore。使用 Spark 免費方案時，在免費額度內不需付費；目前 Firestore 額度為每個專案 1 GiB、每日 50,000 次讀取與 20,000 次寫入。用量超額或 Firebase 方案條款變動可能讓服務暫停或需要升級，請定期檢查 Firebase Console 的用量。

### Firebase 初次設定

1. 在 [Firebase Console](https://console.firebase.google.com/) 建立專案並選擇 Spark 免費方案。
2. 在專案設定新增 Web App，將 Firebase 提供的 `apiKey`、`authDomain`、`projectId`、`appId` 填入 `public/firebase-config.js`。這些是瀏覽器應用程式設定，不是服務帳戶私鑰；**絕不要把服務帳戶 JSON 或私鑰放進 repository**。
3. 到 **Authentication → Sign-in method** 啟用 **Email/Password**。
4. 到 **Firestore Database** 建立資料庫，然後在 **Rules** 貼上並發布本專案的 `firestore.rules`。規則只允許使用者讀寫自己的 UID 文件；不可使用公開讀寫規則。
5. 在 **Authentication → Settings → Authorized domains** 確認包含 `benson941206-beep.github.io`。
6. 推送程式碼到 GitHub `main` 分支，並在 repository **Settings → Pages → Build and deployment → Source** 選擇 **GitHub Actions**。完成後由 [GitHub Pages](https://benson941206-beep.github.io/bookkeeping/) 提供 APP。
7. 在 APP 用 Email 建立帳號；其他裝置使用同一組 Email 與密碼登入，即可共用帳本。

### 匯入現有 SQLite 帳本

1. 在仍可存取舊 SQLite 資料的電腦啟動 `npm start`。
2. 開啟 `http://127.0.0.1:3000/api/export.json`，將回應另存為 JSON 備份。
3. 登入 Firebase 版 APP，前往「帳戶 → 設定與資料 → 匯入 JSON 備份」匯入。匯入會取代該 Firebase 帳號現有資料，請先確認選對帳號。
4. 匯入完成後，在三台裝置都開啟同一個 GitHub Pages 網址並登入相同帳號。修改內容會定期同步。

每個帳號的帳本目前儲存在一份 Firestore 文件中，達到單文件容量限制時需調整資料結構；請定期下載 JSON 備份。

## 專案結構

```text
Bookkeeping/
├── server.js              # Node.js HTTP Server、REST API、資料驗證與持久化
├── public/
│   ├── index.html         # 單頁式介面
│   ├── styles.css         # 響應式與深色模式樣式
│   ├── app.js             # 前端狀態、渲染與互動
│   ├── firebase-store.mjs # Firebase 登入、Firestore 存取與同步
│   └── firebase-config.js # Firebase Web App 設定
├── firestore.rules        # 使用者資料隔離規則
├── firebase.json          # Firebase CLI 規則部署設定
├── test/
│   └── server.test.js     # Node.js 內建測試
├── data/
│   └── .gitkeep           # SQLite 資料庫不會提交到 Git
├── package.json
└── README.md
```

## 本機 API

以下 Node.js API 保留供本機 SQLite 使用、備份與資料遷移。GitHub Pages 上的前端直接使用 Firebase Authentication 與 Firestore，不會呼叫這些 API。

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
- 雲端前端使用 Firebase Authentication 和 Firestore 規則隔離每位使用者的資料
- Firebase Web App 設定會出現在前端程式中；資料安全依賴 Firestore Security Rules，請勿設成公開讀寫
- Spark 是有免費額度的方案，不代表無限用量；請留意 Firebase Console 的用量與方案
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
