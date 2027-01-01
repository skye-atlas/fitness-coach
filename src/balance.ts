import type { DayGoals } from './goals'
import { sumMacros, type PartialMacros } from './nutrition'

/** 空白餐次不產生紀錄。已記錄的餐點只要缺少蛋白質，就無法推算當日剩餘量。 */
export function dailyBalance(goals: DayGoals, rows: PartialMacros[]) {
  const total = sumMacros(rows)
  return {
    kcal: goals.kcalGoal - total.kcal,
    protein: rows.some(row => row.protein == null) ? null : goals.proteinGoal - total.protein,
  }
}

export function gramsLeft(n: number) {
  return n < 1 ? '不到 1 g' : Math.round(n) + ' g'
}
