import { db, type MealLog, type MealType } from './db'
import { hasMacroGap, logName, macroText, sumMacros, ymd } from './nutrition'
import { syncDayMark, writeDayMark, type NewMeal } from './meals'

// 手機從區域網路開啟 HTTP 預覽時也可產生餐點識別碼。
export const newDishId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')

export interface Dish {
  name: string
  items: MealLog[]
}

// 保留食材的原始主鍵和數值。相鄰的舊紀錄可能來自不同次貼上，不能按日期或來源猜測。
export function groupDishes(logs: MealLog[]): Dish[] {
  const groups = new Map<string, Dish>()
  for (const row of logs) {
    const fixed = row.slot && row.meal === 'breakfast'
    const key = row.date + ':' + row.meal + ':' + (row.dishId ? 'dish:' + row.dishId : fixed ? 'fixed' : 'row:' + row.id)
    let dish = groups.get(key)
    if (!dish) {
      dish = { name: row.dishName ?? (fixed ? '固定早餐' : logName(row)), items: [] }
      groups.set(key, dish)
    }
    dish.items.push(row)
  }
  return [...groups.values()]
}

export function dishNutrition(items: MealLog[]) {
  if (!items.some(hasMacroGap)) return macroText(sumMacros(items))
  const totals = sumMacros(items)
  return macroText({
    kcal: totals.kcal,
    protein: items.some(row => row.protein == null) ? undefined : totals.protein,
    carbs: items.some(row => row.carbs == null) ? undefined : totals.carbs,
    fat: items.some(row => row.fat == null) ? undefined : totals.fat,
  })
}

/** 合併、拆分、改名只更新指定列的分組，保留原有來源、早餐項目、缺值及確認狀態。 */
export function groupItems(items: MealLog[], name: string) {
  const dishName = name.trim()
  const dishId = newDishId()
  return db.transaction('rw', db.mealLogs, async () => {
    const current = await db.mealLogs.bulkGet(items.map(i => i.id))
    if (!dishName || !items.length || current.some((row, i) => !row || row.date !== items[0].date ||
      row.meal !== items[0].meal || row.dishId !== items[i].dishId)) throw new Error('餐點內容已變更')
    await db.mealLogs.bulkPut(current.map(row => ({ ...row!, dishId, dishName })))
  })
}

/** 重用整道菜時建立新識別碼，不沿用舊的食材主鍵或早餐勾選狀態。 */
export function repeatDish(dish: Dish, date: string, meal: MealType, factor: number, dishId: string): NewMeal[] {
  return [...dish.items].sort((a, b) => a.id - b.id).map(({ id: _id, slot: _slot, importId: _importId, ...row }) => {
    const scale = (n?: number) => n == null ? undefined : n * factor
    const portion = (row.portion ?? 1) * factor
    return {
      ...row, date, meal, dishId, dishName: dish.name, portion: portion === 1 ? undefined : portion,
      kcal: row.kcal * factor, protein: scale(row.protein), carbs: scale(row.carbs), fat: scale(row.fat),
    }
  })
}

export interface Removal {
  items: MealLog[]
  marked?: boolean
}

export function removeItems(items: MealLog[]): Promise<Removal> {
  return db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
    const date = items[0].date
    const mark = await db.dayMarks.get(date)
    const marked = mark?.dietDone
    const ids = items.map(row => row.id)
    const rows = await db.mealLogs.bulkGet(ids)
    if (rows.some((row, i) => !row || row.date !== date || row.dishId !== items[i].dishId)) throw new Error('餐點內容已變更')
    await db.mealLogs.bulkDelete(ids)
    const empty = !await db.mealLogs.where('date').equals(date).count()
    if (mark && (empty || (mark.dietDone && date === ymd(new Date())))) {
      delete mark.dietDone
      await writeDayMark(mark)
    }
    return { items: rows as MealLog[], marked }
  })
}

export function undoRemoval({ items, marked }: Removal) {
  return db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
    const { date, meal } = items[0]
    const existing = await db.mealLogs.where('date').equals(date).toArray()
    if (items.some(item => item.slot && existing.some(row => row.slot === item.slot))) throw new Error('早餐已重新記錄')
    await db.mealLogs.bulkAdd(items)
    await syncDayMark(date, [meal], true)
    if (marked != null) await db.dayMarks.put({ ...await db.dayMarks.get(date), date, dietDone: marked })
  })
}
