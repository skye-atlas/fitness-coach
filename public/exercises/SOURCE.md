# 動作資料與示範圖片來源

- 來源：https://github.com/yuhonas/free-exercise-db
- 版本（commit）：c1909770434fa72c855a81faf0b5a65d6372da56
- 授權：The Unlicense（repository 標示）。README 未說明照片本身的原始來源；個人使用無虞，公開發布前需另行確認。
- `exercises.json`：原始完整資料（880 個動作），未修改。
- 各資料夾的 `0.jpg`／`1.jpg`：僅下載 `src/data/curated.json` 列出的精選動作，未修改。
- `thumbs/<id>.webp`：由來源的 `0.jpg` 縮成 320×240 的 WebP（`scripts/make-thumbs.mjs`），全部動作都有；來源沒有照片的 7 個動作除外。
- 補充動作（來源資料庫沒有的）：資料放在 `src/data/extra.json`，不寫回 `exercises.json`。
  - `Machine_Lateral_Raise/0.jpg`、`1.jpg` 與對應縮圖：擷取自 wger（https://wger.de/en/exercise/1744/view/）的示範影片，作者 Goulart，授權 CC BY-SA 4.0（https://creativecommons.org/licenses/by-sa/4.0/）。修改：擷取第 1.5 秒與第 2.5 秒的畫面，裁切並縮小為 850×567。這三個圖檔依相同授權（CC BY-SA 4.0）提供。
  - `Machine_Hip_Thrust/`：沿用來源的 `Barbell_Hip_Thrust` 照片（未修改）。`Leg_Raise_Hold/0.jpg`：沿用來源的 `Flat_Bench_Lying_Leg_Raise/1.jpg`（未修改）。
  - `Plate_Loaded_Lat_Pulldown/0.jpg`、`1.jpg` 與對應縮圖：擷取自 wger（https://wger.de/en/exercise/2623/view/）的示範影片，作者 Goulart，授權 CC BY-SA 4.0。修改：擷取第 1.5 秒與第 3.0 秒的畫面，裁切並縮小為 850×567。這三個圖檔依相同授權（CC BY-SA 4.0）提供。
  - `Swiss_Ball_Plank_Leg_Lift/0.jpg`、`1.jpg` 與對應縮圖：Muscle & Fitness 的示範照片（https://www.muscleandfitness.com/exercise/workouts/abs-and-core-exercises/swiss-ball-plank-leg-lift/），著作權屬原權利人。**不是開放授權**：由本專案擁有者取得公開使用的授權（2026-12-30 確認），不適用本 repository 其他檔案的授權，請勿另行轉載。修改：裁切並縮放為 850×567。
- 中文名稱、肌群對應等補充資料放在 `src/data/`，不寫回原始資料。
