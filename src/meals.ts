import { db, type DayMark, type MealLog, type MealType } from './db'
import { ymd } from './nutrition'

export type NewMeal = Omit<MealLog, 'id'>

// 相容舊版的未食用標記。只有舊資料含這些欄位，新紀錄不再需要逐餐標記。
export async function writeDayMark(mark: DayMark) {
  if (!mark.skippedMeals?.length) delete mark.skippedMeals
  if (mark.dietDone == null && !mark.skippedMeals) await db.dayMarks.delete(mark.date)
  else await db.dayMarks.put(mark)
}

// 和寫入餐點使用同一筆交易。改動今天的熱量會取消今天的確認，單純補填營養素則保留。
export async function syncDayMark(date: string, recorded: MealType[], energyChanged: boolean) {
  const mark = await db.dayMarks.get(date)
  if (!mark) return false
  const reset = !!mark.dietDone && energyChanged && date === ymd(new Date())
  if (reset) delete mark.dietDone
  if (mark.skippedMeals) mark.skippedMeals = mark.skippedMeals.filter(m => !recorded.includes(m))
  await writeDayMark(mark)
  return reset
}

export class MealConflict extends Error {}

/** 取代時同一筆交易內核對舊資料、刪除、寫入與更新確認。任一步失敗即保留舊餐點。 */
export function addMeals(items: NewMeal[], replacing?: MealLog[]) {
  return db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
    const date = items[0].date
    if (date > ymd(new Date()) || items.some((item) => item.date !== date ||
      [item.kcal, item.protein, item.carbs, item.fat].some((n) => n != null && (!Number.isFinite(n) || n < 0)))) {
      throw new Error('餐點的日期或數值無效')
    }
    if (replacing) {
      const ids = replacing.map(row => row.id)
      const current = await db.mealLogs.bulkGet(ids)
      if (!ids.length || current.some((row, i) => !row || row.date !== date || row.meal !== items[0].meal ||
        row.slot || row.source !== 'ai' || JSON.stringify(row) !== JSON.stringify(replacing[i]))) {
        throw new MealConflict()
      }
      await db.mealLogs.bulkDelete(ids)
    }
    await db.mealLogs.bulkAdd(items)
    return syncDayMark(date, items.map(item => item.meal), true)
  })
}

export const RECONFIRM = '已取消當日確認，跨日後會自動統計。'
