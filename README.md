# 我的健身日誌

個人用的飲食、重訓、有氧與體態紀錄 App。純前端的 PWA：資料只存在使用者自己的裝置（IndexedDB），不會上傳到任何伺服器。

## 功能

- 飲食：三餐紀錄、食材與食譜（營養值由食材自動加總）、每月固定飲品排程、固定早餐一鍵記錄
- 重訓：教練課與自主訓練紀錄、全螢幕訓練模式、組間計時、雙重漸進法提示、規則式課表推薦
- 有氧：時間、距離、主觀強度紀錄，並納入課表推薦的腿部負荷判斷
- 動作庫：880 個動作可搜尋，其中 91 個精選動作有中文名稱與離線示範圖
- 體態：體重、體脂、腰圍趨勢，減脂目標模擬與 TDEE 反推
- 可安裝到手機主畫面並離線使用；設定頁可匯出／匯入 JSON 備份

## 開發

```
npm install
npm run dev        # 開發伺服器 http://localhost:5173
npm run build      # 型別檢查並建置到 dist/
npm run preview    # 預覽建置結果（含離線支援）
```

推送到 `main` 分支後，GitHub Actions 會自動建置並發布到 GitHub Pages（`.github/workflows/deploy.yml`）。

## 資料來源與授權

動作資料與示範照片來自 [Free Exercise DB](https://github.com/yuhonas/free-exercise-db)（The Unlicense）。
該專案未說明照片本身的原始來源，詳見 `public/exercises/SOURCE.md`。

肌群圖的人體輪廓與肌群路徑來自 [react-native-body-highlighter](https://github.com/HichamELBSI/react-native-body-highlighter)（MIT 授權，Copyright (c) 2022 ELABBASSI Hicham），
授權條文見 `src/data/bodyMap.LICENSE.txt`。

食材營養值為估算參考值，請以實際產品標示為準。本 App 不提供醫療或營養專業建議。
