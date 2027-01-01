import type { BodyLog, DayMark, MealLog, Settings } from './db'
import { addDays, daysBetween, intakeByDay, isPositiveFinite, KCAL_PER_KG, PARTIAL_RATIO, parseYmd } from './nutrition'
import { median, type StrengthTrend, type WaistTrend } from './trends'

/**
 * 依紀錄推算每日消耗，並決定要不要建議調整。
 *
 * 原則：
 * - 先確認資料可信，再談數字。看起來不尋常的日子由使用者確認，不自動排除。
 * - 資料不足時只給參考範圍，不能套用。
 * - 每次只往推算值靠近一半，而且有上限；水分與漏記造成的誤差才不會一次改變太多。
 * - 只給建議，按了確認才會改計畫。
 *
 * 門檻是保守的產品設定，不是臨床標準。
 */

/** 往回看的天數（含今天），切成前後兩半檢查體重有沒有集中在某一段 */
export const CAL_WINDOW = 28
const HALF = CAL_WINDOW / 2
/** 可以套用校正的最少資料量 */
export const CAL_MIN = { weighDays: 10, halfWeighs: 3, spanDays: 21, loggedDays: 21 }
/** 可以先看參考範圍的最少資料量 */
const REFERENCE_MIN = { weighDays: 6, spanDays: 14, loggedDays: 14 }
/** 兩次校正至少相隔幾天 */
export const CAL_INTERVAL = 14
/** 單次最多調整多少 kcal */
export const CAL_STEP = 150
/** 差距在這個範圍內不建議調整 */
export const CAL_CLOSE = 100
/** 差距超過這個範圍時，提醒先核對資料 */
export const CAL_FAR = 300
/** 攝取超過平常的這個倍數時，請使用者確認是否重複記錄 */
const HIGH_RATIO = 1.6
/** 成人的每日消耗不太可能落在這個範圍外，超出代表資料有問題 */
const PLAUSIBLE = [800, 6000]

export interface FlaggedDay {
  date: string
  kcal: number
  reason: 'breakfast' | 'low' | 'high'
}

/**
 * 找出可能漏記或重複記錄、而且使用者還沒確認過的日子。
 * @param goalOf 某一天生效的熱量目標
 */
export function flagDays(mealLogs: MealLog[], marks: DayMark[], today: string, goalOf: (date: string) => number): FlaggedDay[] {
  const from = addDays(today, -(CAL_WINDOW - 1))
  const { byDay } = intakeByDay(mealLogs, marks, today, from, today)
  const confirmed = new Set(marks.filter((m) => m.dietDone != null).map((m) => m.date))
  // 只有固定早餐的日子一定不完整，不拿來代表平常的攝取
  const others = new Set(mealLogs.filter((l) => !(l.slot && l.meal === 'breakfast')).map((l) => l.date))
  const usual = median([...byDay].filter(([date]) => others.has(date)).map(([, kcal]) => kcal))
  const out: FlaggedDay[] = []
  for (const [date, kcal] of byDay) {
    if (date >= today || confirmed.has(date)) continue
    // 平常就漏記很多時，中位數也會偏低；和當時的目標取較高的當基準
    const base = Math.max(usual, goalOf(date))
    const reason = !others.has(date) ? 'breakfast' : kcal < base * PARTIAL_RATIO ? 'low' : kcal > base * HIGH_RATIO ? 'high' : null
    if (reason) out.push({ date, kcal, reason })
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

export interface Calibration {
  weighDays: number
  /** 前 14 天與後 14 天各有幾筆體重 */
  earlyWeighs: number
  lateWeighs: number
  /** 第一筆與最後一筆體重相隔幾天 */
  spanDays: number
  /** 有餐點紀錄且計入推算的天數 */
  loggedDays: number
  /** 有餐點紀錄但未計入推算的天數 */
  partialDays: number
  /** 過去沒有計入的天數，以及其中落在週末的天數 */
  missingDays: number
  missingWeekend: number
  /** 資料量達到可以套用的門檻 */
  ready: boolean
  invalidEnergy?: boolean
  /** 以下在資料量達到參考門檻時才有 */
  avgIntake?: number
  kgPerWeek?: number
  tdee?: number
  /** 體重波動造成的誤差範圍（±kcal），不含漏記 */
  margin?: number
}

/** 平均攝取 − 每日體重變化 × 7700。體重變化取視窗內的線性迴歸斜率。 */
export function calibrateTdee(bodyLogs: BodyLog[], mealLogs: MealLog[], marks: DayMark[], today: string): Calibration {
  const from = addDays(today, -(CAL_WINDOW - 1))
  const middle = addDays(from, HALF)
  const ws = bodyLogs
    .filter((l) => l.weight != null && isPositiveFinite(l.weight) && l.date >= from && l.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date))
  const { byDay, partialDays } = intakeByDay(mealLogs, marks, today, from, today)
  let missingDays = 0, missingWeekend = 0
  for (let d = from; d < today; d = addDays(d, 1)) {
    if (byDay.has(d)) continue
    missingDays++
    if ([0, 6].includes(parseYmd(d).getDay())) missingWeekend++
  }
  const earlyWeighs = ws.filter((l) => l.date < middle).length
  const base = {
    weighDays: ws.length, earlyWeighs, lateWeighs: ws.length - earlyWeighs,
    spanDays: ws.length ? daysBetween(ws[0].date, ws[ws.length - 1].date) : 0,
    loggedDays: byDay.size, partialDays, missingDays, missingWeekend,
  }
  const ready = base.weighDays >= CAL_MIN.weighDays && base.spanDays >= CAL_MIN.spanDays && base.loggedDays >= CAL_MIN.loggedDays
    && Math.min(base.earlyWeighs, base.lateWeighs) >= CAL_MIN.halfWeighs
  if (base.weighDays < REFERENCE_MIN.weighDays || base.spanDays < REFERENCE_MIN.spanDays || base.loggedDays < REFERENCE_MIN.loggedDays) {
    return { ...base, ready }
  }

  const xs = ws.map((l) => daysBetween(from, l.date))
  const ys = ws.map((l) => l.weight!)
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0)
  const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx // kg / 天
  const residual = ys.reduce((s, y, i) => s + (y - my - slope * (xs[i] - mx)) ** 2, 0)
  const error = Math.sqrt(residual / (xs.length - 2) / sxx) * KCAL_PER_KG
  const avgIntake = [...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size
  const tdee = avgIntake - slope * KCAL_PER_KG
  if (!isPositiveFinite(avgIntake) || !(tdee >= PLAUSIBLE[0] && tdee <= PLAUSIBLE[1])) return { ...base, ready, invalidEnergy: true }
  // 約兩個標準誤；再小也不低於 100，份量估算本身就有這個程度的誤差
  return { ...base, ready, avgIntake, kgPerWeek: slope * 7, tdee, margin: Math.max(100, Math.round((error * 2) / 10) * 10) }
}

/** 這次建議採用的每日消耗：往推算值靠近一半，單次不超過上限 */
export function nextTdee(current: number, estimate: number): number {
  const half = (estimate - current) / 2
  return current + Math.round(Math.max(-CAL_STEP, Math.min(CAL_STEP, half)) / 10) * 10
}

/**
 * 體態重組期間先不調低熱量的理由；null 代表照一般流程。
 * 重組模式的熱量等於每日消耗，推算偏低就會直接少吃，而體重上升可能是水分或肌肉。
 * - waist-down：腰圍在縮小，方向正確。
 * - no-waist：沒有腰圍可以判斷。
 * - weak：腰圍沒有上升但肌力下滑，可能是吃不夠或恢復不足。
 * - defer：腰圍持平但肌力進步，可延後一次再看；deferred 是已經延後、還沒到期。
 */
export type Hold = 'waist-down' | 'weak' | 'no-waist' | 'defer' | 'deferred'

export function holdLowering(settings: Settings, waist: WaistTrend | null, strength: StrengthTrend, today: string): Hold | null {
  if (settings.phase !== 'recomp') return null
  if (!waist) return 'no-waist'
  if (waist.state === 'down') return 'waist-down'
  if (waist.state === 'up') return null
  if (strength.state === 'down') return 'weak'
  if (strength.state !== 'up') return null
  const until = settings.calDeferUntil
  if (until && today < until) return 'deferred'
  // 延後到期後給建議，不再無限延後；隔太久就視為新的一輪
  return until && daysBetween(until, today) < CAL_WINDOW ? null : 'defer'
}
