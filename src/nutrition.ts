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

/** 規劃目標時，體重與體脂率取最近幾天的平均（含今天） */
export const BASIS_DAYS = 14

export interface PlanBasis {
  weight?: number
  bodyFat?: number
  /** 採用了哪些量測，給使用者看的說明 */
  text: string
}

/**
 * 規劃用的體重與體脂率。單次體脂可以差到兩個百分點，推算的目標體重會跟著跳，所以用近期平均。
 * 體脂率以同一天的體重加權，等於平均去脂體重除以平均體重。近期沒有量測時才退回最近一次。
 */
export function planBasis(logs: BodyLog[], today: string): PlanBasis {
  const from = addDays(today, -(BASIS_DAYS - 1))
  const past = logs.filter((l) => l.date <= today).sort((a, b) => b.date.localeCompare(a.date))
  const weights = past.filter((l) => l.weight != null && isPositiveFinite(l.weight))
  const fats = past.filter((l) => l.bodyFat != null)
  const ws = weights.filter((l) => l.date >= from)
  const fs = fats.filter((l) => l.date >= from)
  const pairs = fs.filter((l) => l.weight != null)
  const sum = (rows: BodyLog[], f: (l: BodyLog) => number) => rows.reduce((s, l) => s + f(l), 0)
  const weight = ws.length ? sum(ws, (l) => l.weight!) / ws.length : weights[0]?.weight
  const bodyFat = pairs.length ? sum(pairs, (l) => l.weight! * l.bodyFat!) / sum(pairs, (l) => l.weight!)
    : fs.length ? sum(fs, (l) => l.bodyFat!) / fs.length : fats[0]?.bodyFat
  const part = (label: string, value: number | undefined, unit: string, count: number, last?: string) =>
    value == null ? '' : count ? `${label} ${r1(value)}${unit}（近 ${BASIS_DAYS} 天 ${count} 筆平均）` : `${label} ${r1(value)}${unit}（近 ${BASIS_DAYS} 天沒有量測，採用 ${last}）`
  return {
    weight, bodyFat,
    text: [
      part('體重', weight, ' kg', ws.length, weights[0]?.date),
      part('體脂率', bodyFat, '%', pairs.length || fs.length, fats[0]?.date),
    ].filter(Boolean).join('、'),
  }
}

/** 攝取低於當天目標的這個比例時，提醒可能有漏記，不決定是否計入統計 */
export const PARTIAL_RATIO = 0.6

/**
 * 只從實際餐點建立每日攝取，整天空白不算 0 kcal。
 * 過去的紀錄自動計入，保留舊版明確排除的日期。今天尚未結束，須標記記完才計入。
 */
export function intakeByDay(mealLogs: MealLog[], marks: DayMark[], today: string, from: string, to: string) {
  const done = new Map(marks.map((mark) => [mark.date, mark.dietDone]))
  const byDay = new Map<string, number>()
  const excluded = new Set<string>()
  for (const { date, kcal } of mealLogs) {
    if (date < from || date > to || date > today) continue
    if (date === today ? done.get(date) !== true : done.get(date) === false) {
      excluded.add(date)
      continue
    }
    byDay.set(date, (byDay.get(date) ?? 0) + kcal)
  }
  return { byDay, partialDays: excluded.size }
}
