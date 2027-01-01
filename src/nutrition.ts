import type { BodyLog, DayMark, Food, MealLog, Recipe } from './db'

export interface Macros {
  kcal: number
  protein: number
  carbs: number
  fat: number
}

/** 飲食紀錄的營養值：熱量必填，三大營養素沒填時是 undefined（未知），和確認為 0 不同 */
export interface PartialMacros {
  kcal: number
  protein?: number
  carbs?: number
  fat?: number
}

export const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 }

/** 加總「已知」的部分；沒填的營養素不計入，畫面上要另外用 hasMacroGap 提醒合計偏低 */
export function addMacros(a: Macros, b: PartialMacros): Macros {
  return { kcal: a.kcal + b.kcal, protein: a.protein + (b.protein ?? 0), carbs: a.carbs + (b.carbs ?? 0), fat: a.fat + (b.fat ?? 0) }
}

export function sumMacros(list: PartialMacros[]): Macros {
  return list.reduce<Macros>(addMacros, ZERO)
}

/** 三大營養素有任何一項沒填 */
export const hasMacroGap = (m: PartialMacros) => m.protein == null || m.carbs == null || m.fat == null

/** 一筆紀錄的三大營養素文字；沒填的寫「未填」，不寫成 0 */
export function macroText(m: PartialMacros): string {
  if (m.protein == null && m.carbs == null && m.fat == null) return '營養素未填'
  const one = (label: string, n: number | undefined) => `${label} ${n == null ? '未填' : `${r1(n)}g`}`
  return [one('蛋白質', m.protein), one('碳水', m.carbs), one('脂肪', m.fat)].join(' · ')
}

/**
 * 舊版把留空的營養素存成 0。有熱量、三大營養素卻全是 0 的紀錄，幾乎都是當時沒填，改成未知。
 * 20 kcal 以下（黑咖啡、無糖茶）全是 0 是合理的，不動。只有部分留空的舊紀錄分辨不出來，維持原樣。
 */
export const isLegacyBlank = (m: PartialMacros) => m.kcal > 20 && m.protein === 0 && m.carbs === 0 && m.fat === 0

/** 一筆紀錄的名稱；份量不是 1 份時加上倍率 */
export const logName = (l: Pick<MealLog, 'name' | 'portion'>) => (l.portion != null && l.portion !== 1 ? `${l.name} ×${l.portion}` : l.name)

/**
 * 一筆紀錄的描述。食譜與固定早餐的描述是 App 產生的克數，跟著份量換算；
 * AI 或自己寫的文字不改。營養數值被手動覆寫過時註明，避免克數和數值看起來互相矛盾。
 */
export function logDetail(l: MealLog): string {
  if (!l.detail) return ''
  const k = l.portion ?? 1
  const generated = l.recipeId != null || l.slot != null
  const text = k !== 1 && generated
    ? l.detail.replace(/(\d+(?:\.\d+)?)(?=(?:g|mL)(?:＋|$))/g, (n) => String(Math.round(Number(n) * k * 10) / 10))
    : l.detail
  return l.edited ? `原始描述：${text}（數值已手動改過）` : text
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
export const isPositiveFinite = (n: number) => Number.isFinite(n) && n > 0

/** 進度一律截至今天，只用本階段近七日的量測。最近一次量測日期可保留作歷史提示。 */
export function recentWeight(logs: BodyLog[], today: string, phaseStart?: string) {
  const weekStart = addDays(today, -6)
  const from = phaseStart && phaseStart > weekStart ? phaseStart : weekStart
  let latest: BodyLog | undefined
  let count = 0, sum = 0
  for (const log of logs) {
    if (log.weight == null || !isPositiveFinite(log.weight) || log.date > today) continue
    if (!latest || latest.date < log.date) latest = log
    if (log.date >= from) {
      count++
      sum += log.weight
    }
  }
  return { latest, count, average: count ? sum / count : undefined }
}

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
  invalidEnergy?: boolean
  weighDays: number
  /** 視窗內第一筆與最後一筆體重相隔幾天 */
  spanDays: number
  /** 記錄完整、計入推算的天數 */
  loggedDays: number
  /** 有紀錄但沒有確認記完、沒計入的天數 */
  partialDays: number
  windowDays: number
  avgIntake?: number
  kgPerWeek?: number
  tdee?: number
}

/** 校正需要的最少資料量 */
export const CAL_MIN = { weighDays: 6, spanDays: 14, loggedDays: 14 }

/** 反推每日消耗時往回看的天數（含今天） */
export const CAL_WINDOW = 28

/** 一天的攝取低於當天目標的這個比例時，提醒可能有漏記。只用來提醒與預先勾選，不決定是否計入 */
export const PARTIAL_RATIO = 0.6

export interface UnconfirmedDay {
  date: string
  kcal: number
  meals: Set<MealLog['meal']>
}

/**
 * 有飲食紀錄、但使用者還沒回答「記完了嗎」的日子，新到舊；不含今天（今天還沒過完）。
 * 完整與否一律由使用者確認：只記了早餐和午餐的日子如果也算進去，平均攝取會被拉低，
 * 反推出的每日消耗跟著偏低，接著就會建議吃更少。
 */
export function unconfirmedDays(mealLogs: MealLog[], marks: DayMark[], today: string): UnconfirmedDay[] {
  const from = addDays(today, -(CAL_WINDOW - 1))
  const answered = new Set(marks.filter((m) => m.dietDone != null).map((m) => m.date))
  const days = new Map<string, UnconfirmedDay>()
  for (const l of mealLogs) {
    if (l.date < from || l.date >= today || answered.has(l.date)) continue
    const d = days.get(l.date) ?? { date: l.date, kcal: 0, meals: new Set() }
    d.kcal += l.kcal
    d.meals.add(l.meal)
    days.set(l.date, d)
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date))
}

/**
 * 用最近 28 天的體重趨勢（線性迴歸斜率）與平均攝取熱量反推 TDEE。
 * 資料不足時不給數字，避免被水分波動誤導。
 */
export function calibrateTdee(
  bodyLogs: BodyLog[], mealLogs: MealLog[], today: string,
  /** 某一天是否由使用者確認已記完；沒確認的不計入 */
  complete: (date: string) => boolean,
): Calibration {
  const windowDays = CAL_WINDOW
  const from = addDays(today, -(windowDays - 1))
  const ws = bodyLogs.filter((l) => l.weight != null && l.date >= from && l.date <= today)
  const byDay = new Map<string, number>()
  for (const m of mealLogs) {
    if (m.date >= from && m.date <= today) byDay.set(m.date, (byDay.get(m.date) ?? 0) + m.kcal)
  }
  let partialDays = 0
  for (const date of [...byDay.keys()]) {
    if (!complete(date)) {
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
    return { ok: false, reason: `需要至少 ${CAL_MIN.loggedDays} 天確認記完的飲食紀錄。`, ...base }
  }
  const xs = ws.map((l) => daysBetween(from, l.date))
  const ys = ws.map((l) => l.weight!)
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0)
  const sxy = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0)
  const slope = sxy / sxx // kg / 天
  const avgIntake = [...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size
  const tdee = avgIntake - slope * KCAL_PER_KG
  if (!isPositiveFinite(avgIntake) || !isPositiveFinite(tdee)) {
    return { ok: false, ...base, invalidEnergy: true, reason: '平均攝取或推算消耗不是有效的正數。' }
  }
  return { ok: true, ...base, avgIntake, kgPerWeek: slope * 7, tdee }
}
