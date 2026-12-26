# 影食記

個人用嘅飲食記錄 PWA：每餐影相 → Gemini 自動辨識食物、估算份量同營養 → 你確認/微調 → 日／月熱量同營養統計。

- **純前端**：冇後端、冇資料庫伺服器、冇 build step。
- **資料只留喺部手機**：餐點記錄、相片、食物快取全部存喺瀏覽器 IndexedDB；API key 存喺 localStorage。
- **AI**：瀏覽器直接呼叫 Google Gemini API（Interactions API，結構化 JSON 輸出）。
- **介面**：手機優先（iPhone），PWA 可「加入主畫面」。

## 功能

- 影相／由相簿揀相 → AI 分析（食物名、克數、卡路里、蛋白質／碳水／脂肪、煮法、信心）
- 確認畫面可改克數、改食物名、展開改每 100g 營養、刪除／新增項目
- 今日總計（熱量目標進度、蛋白質／碳水／脂肪）
- 統計頁：月曆熱力圖 + 每日熱量棒形圖 + 平均／達標日數；撳日期睇當日明細
- 設定頁：Gemini API key（有「測試連線」）、model、每日目標
- 備份：匯出／匯入 JSON（含相片、記錄、食物快取、目標）
- 食物營養快取：同一食物下次自動沿用你確認過嘅數值

## 檔案

```
index.html              版面外殼
styles.css              樣式（支援深色模式）
app.js                  介面邏輯、流程
db.js                   IndexedDB 儲存層
gemini.js               Gemini API 呼叫、prompt、JSON schema
charts.js               SVG 棒形圖
sw.js                   Service Worker（app shell 離線快取）
manifest.webmanifest    PWA manifest
icons/                  app icons
```

## 部署到 GitHub Pages（免費、HTTPS）

1. 喺 GitHub 開一個新 repository（**Public**，GitHub Pages 免費版要 public；程式碼冇任何密鑰）。
2. 喺呢個資料夾推上去：

   ```bash
   git remote add origin https://github.com/<你嘅帳號>/food-journal.git
   git push -u origin main
   ```

3. GitHub repo → **Settings → Pages** → Source 揀 **Deploy from a branch** → Branch 揀 `main` / `/ (root)` → Save。
4. 等一兩分鐘，開 `https://<你嘅帳號>.github.io/food-journal/`。

> 全部檔案用相對路徑，放喺 `username.github.io` 根目錄或者子路徑都得。

## iPhone 安裝

1. 用 **Safari** 開上面條 link。
2. 撳 「分享」→「加入主畫面」。
3. 之後由主畫面 icon 開，就係全螢幕 App 樣。
4. 記住：資料只存在呢部手機；換機／刪 App 前要先「設定 → 匯出備份」。

## 申請 Gemini API key

1. 去 <https://aistudio.google.com/api-keys>（Google AI Studio，免費）。
2. 建立 API key，copy。
3. 喺 app「設定」頁貼上，撳「測試連線」確認。
4. 預設 model：`gemini-3.5-flash-lite`（每個 model 名可以喺設定改；清單有幾個選項）。

### 費用

- 免費層已經夠個人用（一日幾張相，遠低於每分鐘／每日上限）。
- 免費層嘅資料可能會被 Google 用嚟改善模型；介意嘅話喺同一個 Google Cloud project 開 billing 就係付費層（成本極低，通常每月幾蚊內）。

## 備份

- 「設定 → 匯出備份」：iPhone 會彈分享選單，可以存去「檔案 / iCloud Drive」。
- 「設定 → 匯入備份」：會**取代**現有所有資料。

## 開發（可選）

冇 build step，直接開個靜態 server 就可以本機試：

```bash
python3 -m http.server 8080
# 開 http://localhost:8080
```

> Service Worker 同相機功能需要 `localhost` 或 HTTPS。
