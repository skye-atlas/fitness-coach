import type { BodyLog, Food, MealLog, Recipe } from './db'

export interface Macros {
  kcal: number
  protein: number
  carbs: number
  fat: number
}

export const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 }

export function addMacros(a: Macros, b: Macros): Macros {
  return { kcal: a.kcal + b.kcal, protein: a.protein + b.protein, carbs: a.carbs + b.carbs, fat: a.fat + b.fat }
}

export function sumMacros(list: Macros[]): Macros {
  return list.reduce(addMacros, ZERO)
}

/** 食材的計量單位文字 */
export const unitOf = (food: Food | undefined) => (food?.unit === 'ml' ? 'mL' : 'g')

/** @param grams 用量，單位依食材而定（公克或毫升） */
export function foodMacros(food: Food | undefined, grams: number): Macros {
  if (!food) return ZERO
  const k = grams / 100
  return { kcal: food.kcal * k, protein: food.protein * k, carbs: food.carbs * k, fat: food.fat * k }
}

/** @param portion 份量倍數，例如半份是 0.5 */
export function recipeMacros(recipe: Recipe, foods: Map<number, Food>, portion = 1): Macros {
  return sumMacros(recipe.items.map((it) => foodMacros(foods.get(it.foodId), it.grams * portion)))
}

export function recipeDetail(recipe: Recipe, foods: Map<number, Food>, portion = 1): string {
  return recipe.items
    .map((it) => `${foods.get(it.foodId)?.name ?? '？'}${Math.round(it.grams * portion * 10) / 10}${unitOf(foods.get(it.foodId))}`)
    .join('＋')
}

export const r1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1)
export const r0 = (n: number) => Math.round(n).toString()

// ── 日期工具（一律使用本地時區的 YYYY-MM-DD）──────────────

export function ymd(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export function parseYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(s: string, n: number): string {
  const d = parseYmd(s)
  d.setDate(d.getDate() + n)
  return ymd(d)
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86400000)
}

/** 該日期所在週的週一 */
export function weekStart(s: string): string {
  const d = parseYmd(s)
  return addDays(s, -((d.getDay() + 6) % 7))
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
export function formatDate(s: string): string {
  const d = parseYmd(s)
  return `${d.getMonth() + 1}月${d.getDate()}日 星期${WEEKDAYS[d.getDay()]}`
}

// ── 體重趨勢與 TDEE 校正 ─────────────────────────────────

export const KCAL_PER_KG = 7700

/** 每個量測日往前 7 天（含當日）的平均體重 */
export function movingAverage(logs: BodyLog[]): { date: string; value: number }[] {
  const ws = logs.filter((l) => l.weight != null)
  return ws.map((l) => {
    const from = addDays(l.date, -6)
    const win = ws.filter((x) => x.date >= from && x.date <= l.date)
    return { date: l.date, value: win.reduce((s, x) => s + x.weight!, 0) / win.length }
  })
}

export interface Calibration {
  ok: boolean
  reason?: string
  weighDays: number
  /** 視窗內第一筆與最後一筆體重相隔幾天 */
  spanDays: number
  /** 記錄完整、計入推算的天數 */
  loggedDays: number
  /** 有紀錄但看起來沒記完、沒計入的天數 */
  partialDays: number
  windowDays: number
  avgIntake?: number
  kgPerWeek?: number
  tdee?: number
}

/** 校正需要的最少資料量 */
export const CAL_MIN = { weighDays: 6, spanDays: 14, loggedDays: 14 }

/** 沒有標記「已記完」的日子，攝取低於當天目標的這個比例就視為沒記完 */
export const PARTIAL_RATIO = 0.6

/**
 * 這一天的飲食紀錄算不算完整。
 * 只記了早餐的日子如果也算進去，平均攝取會被拉低，反推出的每日消耗跟著偏低，接著就會建議吃更少。
 * 使用者標記過「已記完」就以標記為準；沒標記的，用攝取是否達到目標的六成粗略判斷。
 */
export function isCompleteDay(kcal: number, done: boolean | undefined, goalKcal: number): boolean {
  return done ?? kcal >= goalKcal * PARTIAL_RATIO
}

/**
 * 用最近 28 天的體重趨勢（線性迴歸斜率）與平均攝取熱量反推 TDEE。
 * 資料不足時不給數字，避免被水分波動誤導。
 */
export function calibrateTdee(
  bodyLogs: BodyLog[], mealLogs: MealLog[], today: string,
  /** 判斷某一天的紀錄是否完整；沒給時所有有紀錄的日子都算 */
  complete: (date: string, kcal: number) => boolean = () => true,
): Calibration {
  const windowDays = 28
  const from = addDays(today, -(windowDays - 1))
  const ws = bodyLogs.filter((l) => l.weight != null && l.date >= from && l.date <= today)
  const byDay = new Map<string, number>()
  for (const m of mealLogs) {
    if (m.date >= from && m.date <= today) byDay.set(m.date, (byDay.get(m.date) ?? 0) + m.kcal)
  }
  let partialDays = 0
  for (const [date, kcal] of byDay) {
    if (!complete(date, kcal)) {
      byDay.delete(date)
      partialDays += 1
    }
  }
  const spanDays = ws.length ? daysBetween(ws[0].date, ws[ws.length - 1].date) : 0
  const base = { weighDays: ws.length, spanDays, loggedDays: byDay.size, partialDays, windowDays }
  if (ws.length < CAL_MIN.weighDays || spanDays < CAL_MIN.spanDays) {
    return { ok: false, reason: `需要至少 ${CAL_MIN.weighDays} 次體重紀錄，且橫跨 ${CAL_MIN.spanDays} 天以上。`, ...base }
  }
  if (byDay.size < CAL_MIN.loggedDays) {
    return { ok: false, reason: `需要至少 ${CAL_MIN.loggedDays} 天有完整的飲食紀錄。`, ...base }
  }
  const xs = ws.map((l) => daysBetween(from, l.date))
  const ys = ws.map((l) => l.weight!)
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0)
  const sxy = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0)
  const slope = sxy / sxx // kg / 天
  const avgIntake = [...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size
  return { ok: true, ...base, avgIntake, kgPerWeek: slope * 7, tdee: avgIntake - slope * KCAL_PER_KG }
}
