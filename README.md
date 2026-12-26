# 影食記

個人用嘅飲食記錄 PWA：每餐影相 → AI 自動辨識食物、估算份量同營養 → 你確認/微調 → 日／月熱量同營養統計。

- **純前端**：冇後端、冇資料庫伺服器、冇 build step。
- **資料只留喺部手機**：餐點記錄、相片、食物快取全部存喺瀏覽器 IndexedDB；API key 存喺 localStorage。
- **AI**：瀏覽器直接呼叫 OpenAI 兼容嘅 chat completions API（預設 OpenRouter；亦可揀阿里雲百煉 Qwen 或者自訂網址）。
- **介面**：手機優先（iPhone），PWA 可「加入主畫面」。

## 功能

- 影相／由相簿揀相 → AI 分析（食物名、克數、卡路里、蛋白質／碳水／脂肪、煮法、信心）
- 確認畫面可改克數、改食物名、展開改每 100g 營養、刪除／新增項目
- 今日總計（熱量目標進度、蛋白質／碳水／脂肪）
- 統計頁：月曆熱力圖 + 每日熱量棒形圖 + 平均／達標日數；撳日期睇當日明細
- 設定頁：AI 供應商、API key（有「測試連線」）、model、每日目標
- 備份：匯出／匯入 JSON（含相片、記錄、食物快取、目標）
- 食物營養快取：同一食物下次自動沿用你確認過嘅數值

## 檔案

```
index.html              版面外殼
styles.css              樣式（支援深色模式）
app.js                  介面邏輯、流程
db.js                   IndexedDB 儲存層
ai.js                   AI API 呼叫、prompt、供應商清單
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

## 申請 API key（OpenRouter，香港可用）

1. 去 <https://openrouter.ai> 註冊，再去 <https://openrouter.ai/settings/keys> 建立 API key，copy。
2. 喺 app「設定」頁：供應商揀 **OpenRouter**，貼上 key，撳「測試連線」，再撳「儲存設定」。
3. 預設 model：`openrouter/free`（自動揀一個可用嘅免費 model）。留意 `google/gemma-…:free` 由 Google AI Studio 提供，香港用唔到。Model 清單有其他選項，亦可以自己打任何支援圖片輸入嘅 model 名。

### 費用

- 名字以 `:free` 結尾嘅 model 免費，但有每日次數上限，繁忙時可能要重試；免費 model 嘅資料可能會被供應商用嚟改善模型。
- 想穩定啲可以喺 OpenRouter 增值少量金額，改用平價 model（例如 `qwen/qwen3.7-flash`），每張相成本極低。

### 其他供應商

- **阿里雲百煉 Qwen（國際版）**：設定頁揀呢個供應商，model 用 `qwen-vl-plus` 或 `qwen-vl-max`。
- **自訂**：任何 OpenAI 兼容服務，填 API 網址（以 `/v1` 結尾）、key、model。服務要容許瀏覽器直接呼叫（CORS）。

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
