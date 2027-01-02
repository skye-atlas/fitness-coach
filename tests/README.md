# 小芽回歸測試對照

沿用「小芽使用體驗與跨頁邏輯審查」的編號與優先順序。執行方式見[專案說明](../README.md#自動化測試)。每個情境使用獨立的 Chromium 環境、合成資料和台北時區，在 360 × 740 與 390 × 844 兩種觸控視窗驗證。

| 編號 | 優先級 | 驗收行為 | Playwright |
| --- | --- | --- | --- |
| 1 | P0 | 備份缺表、欄位異常或關聯失效時，保留原資料。寫入中斷時回復原狀，舊設定損壞時仍能匯入。 | [backup](./backup.spec.ts) |
| 2 | P0 | 校正消耗、取整結果或扣除赤字後的熱量無效時，阻擋套用並保留歷史。 | [energy](./energy.spec.ts) |
| 3 | P1 | 以今天為基準計算本階段近七日平均。只有舊體重時，回顧引導補量測。 | [energy](./energy.spec.ts) |
| 4 | P1 | 設定與回顧切換階段時，預覽並重設起點。同階段微調才沿用舊起點。 | [energy](./energy.spec.ts)、[goals](./goals.spec.ts) |
| 5 | P1 | 正式進度只依實際攝取。固定早餐只預排飲品，其他食材另記。 | [meal-flows](./meal-flows.spec.ts)、[diet](./diet.spec.ts) |
| 6 | P1 | 更換排程後保留已記錄的早餐。換機還原同日飲品勾選狀態，隔日依當天配方重新預排。 | [meal-flows](./meal-flows.spec.ts)、[backup](./backup.spec.ts) |
| 7 | P1 | 跨夜和回到前景時更新首頁。禁止新增、確認或匯入未來的飲食紀錄。 | [meal-flows](./meal-flows.spec.ts)、[dates](./dates.spec.ts)、[backup](./backup.spec.ts) |
| 8 | P1 | 相同動作追加組數，舊課表不重複計數。六組只做三組時仍在訓練中。 | [player](./player.spec.ts) |
| 9 | P1 | 棒式依秒數輸入與回看，保留先前以次數記錄的組數。 | [player](./player.spec.ts) |
| 10 | P1 | 推薦減量會沿用至播放器與續練，換動作後按該動作歷史更新建議。 | [player](./player.spec.ts) |
| 11 | P1 | 無效體態、熱量、個人資料、天數、重量、次數、時間、用量與日期不寫入。徒手可填 0 kg。 | [backup](./backup.spec.ts)、[goals](./goals.spec.ts)、[player](./player.spec.ts)、[cardio](./cardio.spec.ts)、[meal-flows](./meal-flows.spec.ts) |
| 12 | P1 | 食材四欄需填齊，可明填 0。只記一餐時保留未知營養素。 | [foods](./foods.spec.ts)、[diet](./diet.spec.ts) |
| 13 | P1 | 快速連按只儲存一次。刪除餐點會撤銷當日確認，復原時一併還原。 | [meal-flows](./meal-flows.spec.ts)、[cardio](./cardio.spec.ts)、[foods](./foods.spec.ts) |
| 14 | P1 | 核對每日攝取差額在 −101、−100、0、100、101 kcal 的分類，從回顧直達能量分析。 | [energy](./energy.spec.ts) |
| 15 | P1 | 有氧補登只比較早於所選日期的紀錄。 | [cardio](./cardio.spec.ts) |
| 16 | P2 | 小芽依紀錄識別碼開啟同名餐點、聚焦缺欄，存檔後回到該筆。 | [meal-flows](./meal-flows.spec.ts)、[diet](./diet.spec.ts) |
| 17 | P2 | 分開顯示已確認、待補營養與訓練完成狀態，輪播提示不矛盾。 | [meal-flows](./meal-flows.spec.ts)、[diet](./diet.spec.ts)、[training](./training.spec.ts) |
| 18 | P2 | 完成組數與休息鍵在兩種高度的首屏完整顯示，位置穩定。 | [player](./player.spec.ts) |
| 19 | P2 | 返回先關閉動作搜尋，保留輸入。復原組數會取消休息，有氧切頁可接續。 | [player](./player.spec.ts)、[cardio](./cardio.spec.ts) |
| 20 | P2 | 新增餐點草稿依日期與餐別隔離，編輯依紀錄隔離。可繼續或捨棄，還原備份後清除。 | [meal-flows](./meal-flows.spec.ts)、[backup](./backup.spec.ts) |
| 21 | P2 | 連續英文餐名換行，保留熱量、刪除鍵、插畫與五個導覽鍵。 | [meal-flows](./meal-flows.spec.ts)、[mobile](./mobile.spec.ts) |
| 22 | P2 | 早餐飲品的核取方塊與標題共用至少 44 像素高的點按區。 | [meal-flows](./meal-flows.spec.ts) |
| 23 | P2 | 有實際紀錄的日期跨日後自動統計，保留舊版明確排除的日期，空白日不計入。 | [confirmation](./confirmation.spec.ts)、[dates](./dates.spec.ts) |
| 24 | P2 | 有氧計入連續紀錄，同日只算一次。伸展預覽與週統計都不計有氧負荷。 | [meal-flows](./meal-flows.spec.ts)、[cardio](./cardio.spec.ts) |
| 25 | P2 | 手動調整後分開顯示數值來源與階段狀態，歷史仍採當時目標。 | [goals](./goals.spec.ts) |

備份第 4 版保留餐點分組和舊版未食用標記，仍可還原第 1 至 3 版。新匯入的 AI 料理會保留批次和食材類型。舊紀錄缺少批次時，只能取代選中的單道料理。第 3 版起包含早餐偏好。第 1、2 版沒有這些資料，匯入後會清除目的裝置原有的早餐偏好。餐點草稿保存在同一個瀏覽器分頁，不隨匯出檔移轉。首頁只接續今天的草稿，過去的草稿可從當天日誌接續。有氧草稿只保留當日。餐點及有氧的刪除復原限目前畫面 12 秒。

新版另以 [daily-balance](./daily-balance.spec.ts) 驗證當日剩餘量及記完後的回顧，以 [preview](./preview.spec.ts) 核對四種新增方式的餐前預覽與實際寫入。[home-fold](./home-fold.spec.ts) 涵蓋首頁收合、展開與跨頁早餐確認，[meal-shortcuts](./meal-shortcuts.spec.ts) 驗證簡化新增入口與手動帶入舊資料。

[recomp](./recomp.spec.ts) 涵蓋每日消耗校正與體態重組：不尋常飲食日的批次確認與還原、資料門檻與參考範圍、每次只調一半且最多 150 kcal、間隔 14 天、重組期間暫緩調低熱量的各種情況、規劃採用近 14 天平均、切換到重組的預覽與取消，以及每週回顧的判定結果。

[draft-resume](./draft-resume.spec.ts) 核對草稿更新順序、跨頁與跨日接續、修改與取代、體態趨勢入口，以及只在設定頁顯示的備份提醒。[backup](./backup.spec.ts) 另檢查匯出日期、取消分享、自動下載受阻時的手動下載與還原，以及底部導覽列是否遮住訊息。[training](./training.spec.ts) 測試推薦課表、自訂、補登、接續及追加操作。

[ai-dishes](./ai-dishes.spec.ts) 核對複製提示詞成功、失敗及重試時，貼上框和其他操作的位置是否穩定。[energy](./energy.spec.ts) 檢查體態歷史預設顯示最近 5 筆、逐次展開與收合，以及超過 30 筆時的趨勢與補登。

[reimport](./reimport.spec.ts) 測試單道或同批取代、跨分頁編輯衝突、交易失敗復原、餐點轉食譜與醬料缺值。[training-analysis](./training-analysis.spec.ts) 核對歷史動作比較、計次與計時、近期推薦與替換。[cardio](./cardio.spec.ts) 驗證同條件表現比較。

[ai-dishes](./ai-dishes.spec.ts) 核對多道料理、舊格式與未送出草稿，確認湯汁和醬料跟著整道料理的實際食用份量換算，並驗證疑問提示與營養缺值。[dish-journal](./dish-journal.spec.ts) 涵蓋改名、合併、拆分、重用、同名餐點與整道刪除復原。[empty-meals](./empty-meals.spec.ts) 檢查空白餐次、營養缺值與小芽提醒。
