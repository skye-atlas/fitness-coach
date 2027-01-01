import type { BodyLog, Exercise, WorkoutSession } from './db'
import { addDays, daysBetween } from './nutrition'
import { e1rm } from './workout'

/**
 * 腰圍與肌力的走向。每週回顧和能量校正共用，兩邊才不會對同一份紀錄給出不同說法。
 * 門檻是保守的經驗值，不是臨床標準。
 */

/** 腰圍：至少兩筆、相隔這麼多天，變化達這個公分數才算有動（量測誤差約 0.5 cm） */
const WAIST_SPAN = 10
const WAIST_STEP = 0.5
/** 主要動作的估計最大肌力掉多少算下滑 */
const STRENGTH_DROP = 0.05
/** 所有可比較動作的變化中位數達這個比例，才算整體進步或退步 */
const STRENGTH_STEP = 0.02
/** 只比一個動作容易被當天狀況影響，至少要兩個才判斷整體走向 */
const MIN_COMPARED = 2

export interface WaistTrend {
  change: number
  from: number
  to: number
  state: 'down' | 'flat' | 'up'
}

/** 期間內第一筆和最後一筆腰圍的變化；紀錄不足時是 null */
export function waistTrend(logs: BodyLog[], from: string, today: string): WaistTrend | null {
  const rows = logs.filter((l) => l.waist != null && l.date >= from && l.date <= today).sort((a, b) => a.date.localeCompare(b.date))
  const first = rows[0], last = rows[rows.length - 1]
  if (rows.length < 2 || daysBetween(first.date, last.date) < WAIST_SPAN) return null
  // 公分數只記到小數一位，先去掉浮點誤差再和門檻比
  const change = Math.round((last.waist! - first.waist!) * 100) / 100
  return { change, from: first.waist!, to: last.waist!, state: change <= -WAIST_STEP ? 'down' : change >= WAIST_STEP ? 'up' : 'flat' }
}

/** 各動作在某段期間內的最佳表現 */
function bestByExercise(sessions: WorkoutSession[], from: string, to: string): Map<number, number> {
  const out = new Map<number, number>()
  for (const s of sessions) {
    if (s.date < from || s.date > to) continue
    for (const set of s.sets) {
      if (!(set.weight > 0) || !(set.reps > 0)) continue
      const v = e1rm(set.weight, set.reps)
      if (v > (out.get(set.exerciseId) ?? 0)) out.set(set.exerciseId, v)
    }
  }
  return out
}

export interface StrengthTrend {
  compared: number
  dropped: { name: string; pct: number }[]
  /** 整體走向；可比較的動作不足時是 null */
  state: 'up' | 'flat' | 'down' | null
}

/** 最近 14 天和之前 28 天都做過的動作，比較最佳表現 */
export function strengthTrend(sessions: WorkoutSession[], exercises: Exercise[], today: string): StrengthTrend {
  const recent = bestByExercise(sessions, addDays(today, -13), today)
  const earlier = bestByExercise(sessions, addDays(today, -41), addDays(today, -14))
  const names = new Map(exercises.map((e) => [e.id, e.name]))
  const dropped: StrengthTrend['dropped'] = []
  const changes: number[] = []
  for (const [id, now] of recent) {
    const before = earlier.get(id)
    if (!before) continue
    const change = now / before - 1
    changes.push(change)
    if (change <= -STRENGTH_DROP) dropped.push({ name: names.get(id) ?? '動作', pct: Math.round(-change * 100) })
  }
  dropped.sort((a, b) => b.pct - a.pct)
  const middle = median(changes)
  return {
    compared: changes.length, dropped,
    state: changes.length < MIN_COMPARED ? null
      : dropped.length * 2 >= changes.length || middle <= -STRENGTH_STEP ? 'down'
      : middle >= STRENGTH_STEP ? 'up' : 'flat',
  }
}

export function median(values: number[]): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
