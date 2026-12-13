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

export function foodMacros(food: Food | undefined, grams: number): Macros {
  if (!food) return ZERO
  const k = grams / 100
  return { kcal: food.kcal * k, protein: food.protein * k, carbs: food.carbs * k, fat: food.fat * k }
}

export function recipeMacros(recipe: Recipe, foods: Map<number, Food>): Macros {
  return sumMacros(recipe.items.map((it) => foodMacros(foods.get(it.foodId), it.grams)))
}

export function recipeDetail(recipe: Recipe, foods: Map<number, Food>): string {
  return recipe.items.map((it) => `${foods.get(it.foodId)?.name ?? '？'}${it.grams}g`).join('＋')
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
  loggedDays: number
  windowDays: number
  avgIntake?: number
  kgPerWeek?: number
  tdee?: number
}

/** 校正需要的最少資料量 */
export const CAL_MIN = { weighDays: 6, spanDays: 14, loggedDays: 14 }

/**
 * 用最近 28 天的體重趨勢（線性迴歸斜率）與平均攝取熱量反推 TDEE。
 * 資料不足時不給數字，避免被水分波動誤導。
 */
export function calibrateTdee(bodyLogs: BodyLog[], mealLogs: MealLog[], today: string): Calibration {
  const windowDays = 28
  const from = addDays(today, -(windowDays - 1))
  const ws = bodyLogs.filter((l) => l.weight != null && l.date >= from && l.date <= today)
  const byDay = new Map<string, number>()
  for (const m of mealLogs) {
    if (m.date >= from && m.date <= today) byDay.set(m.date, (byDay.get(m.date) ?? 0) + m.kcal)
  }
  const spanDays = ws.length ? daysBetween(ws[0].date, ws[ws.length - 1].date) : 0
  const base = { weighDays: ws.length, spanDays, loggedDays: byDay.size, windowDays }
  if (ws.length < CAL_MIN.weighDays || spanDays < CAL_MIN.spanDays) {
    return { ok: false, reason: `需要至少 ${CAL_MIN.weighDays} 次體重紀錄，且橫跨 ${CAL_MIN.spanDays} 天以上。`, ...base }
  }
  if (byDay.size < CAL_MIN.loggedDays) {
    return { ok: false, reason: `需要至少 ${CAL_MIN.loggedDays} 天有飲食紀錄。`, ...base }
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
