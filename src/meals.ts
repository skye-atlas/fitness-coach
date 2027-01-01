import { db, type DayMark, type MealLog, type MealType } from './db'
import { ymd } from './nutrition'

export type NewMeal = Omit<MealLog, 'id'>

// 操作同一筆日標記時保留其他餐次。沒有回答也沒有略過時才移除整筆。
export async function writeDayMark(mark: DayMark) {
  if (!mark.skippedMeals?.length) delete mark.skippedMeals
  if (mark.dietDone == null && !mark.skippedMeals) await db.dayMarks.delete(mark.date)
  else await db.dayMarks.put(mark)
}

export function setMealSkipped(date: string, meal: MealType, skipped: boolean) {
  return db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
    if (date > ymd(new Date())) return
    if (skipped && await db.mealLogs.where('date').equals(date).filter(row => row.meal === meal).count()) return
    const mark = await db.dayMarks.get(date) ?? { date }
    const meals = new Set(mark.skippedMeals)
    if (skipped) meals.add(meal)
    else meals.delete(meal)
    await writeDayMark({ ...mark, skippedMeals: [...meals] })
  })
}

// 和寫入餐點使用同一筆交易。改動熱量需要再次確認，單純補填營養素則保留確認。
export async function syncDayMark(date: string, recorded: MealType[], energyChanged: boolean) {
  const mark = await db.dayMarks.get(date)
  if (!mark) return false
  const reset = !!mark.dietDone && energyChanged
  if (reset) delete mark.dietDone
  if (mark.skippedMeals) mark.skippedMeals = mark.skippedMeals.filter(m => !recorded.includes(m))
  await writeDayMark(mark)
  return reset
}

export function addMeals(items: NewMeal[]) {
  return db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
    const date = items[0].date
    if (date > ymd(new Date()) || items.some((item) => item.date !== date ||
      [item.kcal, item.protein, item.carbs, item.fat].some((n) => n != null && (!Number.isFinite(n) || n < 0)))) {
      throw new Error('餐點的日期或數值無效')
    }
    await db.mealLogs.bulkAdd(items)
    return syncDayMark(date, items.map(item => item.meal), true)
  })
}

export const RECONFIRM = '已取消當日確認，重新確認後才會計入回顧。'
