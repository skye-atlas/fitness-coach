import { db, type GoalRecord, type Settings } from './db'

export type DayGoals = Pick<Settings, 'kcalGoal' | 'proteinGoal' | 'carbGoal' | 'fatGoal'>

/** 第一次留下目標歷史時，順便把「在那之前用的數值」存成這個日期的一筆，過去的日誌才有東西可以對照 */
export const BASELINE_DATE = '1970-01-01'

const later = (a: GoalRecord, b: GoalRecord) => a.date > b.date || (a.date === b.date && a.id > b.id)

/**
 * 某一天生效的飲食目標。
 * 過去的日誌要和當時的目標比，不是和今天的目標比；否則改過目標後，回頭看舊紀錄的達標狀況會全部跑掉。
 * - 最新一筆歷史生效之後（含當天）：用目前的設定。
 * - 更早的日期：用當時生效的那一筆。
 * - 比最早一筆還早：只能用最早那一筆當近似值。
 */
export function goalsOn(date: string, history: GoalRecord[], settings: Settings): DayGoals {
  if (!history.length) return settings
  let latest = history[0]
  let earliest = history[0]
  let active: GoalRecord | undefined
  for (const h of history) {
    if (later(h, latest)) latest = h
    if (later(earliest, h)) earliest = h
    if (h.date <= date && (!active || later(h, active))) active = h
  }
  if (!active) return earliest
  return active === latest ? settings : active
}

/**
 * 留一筆目標歷史。需在包含 goalHistory 的交易裡呼叫，並在寫入新設定「之前」傳入當時的設定。
 */
export async function addGoalRecord(rec: Omit<GoalRecord, 'id'>, before: Settings): Promise<void> {
  if ((await db.goalHistory.count()) === 0) {
    await db.goalHistory.add({
      date: BASELINE_DATE, kcalGoal: before.kcalGoal, proteinGoal: before.proteinGoal, carbGoal: before.carbGoal, fatGoal: before.fatGoal,
      tdee: before.tdee, startWeight: 0, targetWeight: 0, source: 'baseline',
    })
  }
  await db.goalHistory.add(rec)
}

/** 目標歷史每一筆的說明文字 */
export function goalRecordLabel(h: GoalRecord): string {
  if (h.source === 'baseline') return '最初的設定'
  if (h.source === 'manual') return '手動調整'
  if (h.source === 'calibrated') return '依紀錄校正'
  return h.kind === 'adjust' ? '調整計畫' : '開始新階段'
}
