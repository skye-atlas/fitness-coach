import { db, type MealLog } from './db'
import { ymd } from './nutrition'

export type NewMeal = Omit<MealLog, 'id'>

// 異動當天餐點後，已確認的總量就不再有效。寫入餐點和撤銷確認必須一起成功。
export async function clearConfirmation(date: string) {
  if (!(await db.dayMarks.get(date))?.dietDone) return false
  await db.dayMarks.delete(date)
  return true
}

export function addMeals(items: NewMeal[]) {
  return db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
    const date = items[0].date
    if (date > ymd(new Date()) || items.some((item) => item.date !== date ||
      [item.kcal, item.protein, item.carbs, item.fat].some((n) => n != null && (!Number.isFinite(n) || n < 0)))) {
      throw new Error('餐點的日期或數值無效')
    }
    await db.mealLogs.bulkAdd(items)
    return clearConfirmation(date)
  })
}

export const RECONFIRM = '已取消當日確認，重新確認後才會計入回顧。'
