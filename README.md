# 我的健身日誌

個人用的飲食、重訓、有氧與體態紀錄 App。純前端的 PWA：資料只存在使用者自己的裝置（IndexedDB），不會上傳到任何伺服器。

## 功能

- 飲食日誌可按餐點檢視、合併與拆分食材，並支援 AI 匯入、實際食用份量調整、跨頁接續草稿、加入前預覽、指定取代、轉存食譜與每月早餐飲品計畫。其他早餐可另外記錄。跨日後自動統計有餐點的日期
- 重訓：教練課與自主訓練紀錄、全螢幕訓練模式、組間計時、雙重漸進法提示、同重量比較、四週趨勢、直接啟動推薦課表或自行安排
- 有氧：時間、距離、主觀強度紀錄、各項目暫存當日草稿與同條件表現比較，並納入課表推薦的腿部負荷判斷
- 動作庫：880 個動作可搜尋，其中 91 個精選動作有中文名稱與離線示範圖
- 體態：體重、體脂、腰圍趨勢，減脂目標模擬；依近 28 天紀錄推算每日消耗，先確認不尋常的飲食日，按確認才調整計畫
- 目標：減脂、維持或體態重組（不設目標體重，看腰圍與肌力），規劃採用近 14 天平均
- 可安裝到手機主畫面並離線使用。設定頁可匯出及還原 JSON 備份，每累積七個有紀錄的新日期提醒匯出

## 開發

```
npm install
npm run dev        # 開發伺服器 http://localhost:5173
npm run build      # 型別檢查並建置到 dist/
npm run preview    # 預覽建置結果（含離線支援）
```

## 自動化測試

安裝專案依賴後，首次執行或升級 Playwright 時下載對應的 Chromium。

```sh
npx playwright install chromium --only-shell
npm test
```

`npm test` 會重新建置、檢查測試程式的型別，並在 `127.0.0.1:4174` 啟動獨立預覽。每個案例使用全新的瀏覽器環境與測試資料，模擬 390 × 844 和 360 × 740 兩種觸控螢幕，時區為台北。測試涵蓋五頁導覽、飲食與小芽提示、離線重開、訓練接續、歷史目標、計畫切換、跨週統計與備份還原。各項修正的驗收條件與對應檔案見[回歸測試對照](tests/README.md)。

若 Windows 連續重跑出現 `ERR_ADDRESS_IN_USE`，可設定 `PLAYWRIGHT_PORT` 改用其他本機連接埠，或將 `PLAYWRIGHT_HOST` 設為 `::1` 改用 IPv6。設定 `PLAYWRIGHT_LOCAL_ASSETS=1` 可讓 Playwright 直接從 `dist` 讀取靜態資源，減少本機連線。Service Worker 和標示 `@offline` 的測試仍使用預覽服務。

只重跑部分案例時，先確認 `dist/` 是最新建置。例如 `npm run test:e2e -- tests/diet.spec.ts --project=compact` 只跑小螢幕飲食測試。失敗時可在 `test-results/` 查看截圖，並用 `npx playwright show-trace <trace.zip 的路徑>` 檢視操作過程。

推送到 `main` 後，GitHub Actions 會先建置並執行測試，通過後才發布到 GitHub Pages（`.github/workflows/deploy.yml`）。

## 資料來源與授權

動作資料與示範照片來自 [Free Exercise DB](https://github.com/yuhonas/free-exercise-db)（The Unlicense）。
該專案未說明照片本身的原始來源，詳見 `public/exercises/SOURCE.md`。

肌群圖的人體輪廓與肌群路徑來自 [react-native-body-highlighter](https://github.com/HichamELBSI/react-native-body-highlighter)（MIT 授權，Copyright (c) 2022 ELABBASSI Hicham），
授權條文見 `src/data/bodyMap.LICENSE.txt`。

食材營養值為估算參考值，請以實際產品標示為準。本 App 不提供醫療或營養專業建議。
