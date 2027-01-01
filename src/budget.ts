import type { DayGoals } from './goals'
import { sumMacros, type PartialMacros } from './nutrition'
import type { MealLog } from './db'

export type MainMeal = 'lunch' | 'dinner'

/** 平均每餐剩不到這個熱量時，不再鼓勵照額度吃，改提醒正常吃、看整週平均 */
export const MIN_MEAL_KCAL = 250

export interface Budget {
  /** 扣掉已記錄和預扣的早餐後，今天還剩多少；負數代表超過目標 */
  kcal: number
  /** 只依實際紀錄計算，預留不代表吃過 */
  actualProteinLeft: number | null
  /** 剩餘蛋白質；有餐點沒填蛋白質時無法判斷，為 null */
  protein: number | null
  /** 預扣的固定早餐熱量（還沒記錄的部分） */
  reservedKcal: number
  /** 還沒記錄的正餐，額度平均分給這幾餐 */
  meals: MainMeal[]
  /** 平均每一餐的額度；正餐都記錄了，或已經沒有額度時為 null */
  perMeal: { kcal: number; protein: number | null } | null
}

/** 午晚餐額度＝當天目標 − 已記錄（含點心）− 還沒記錄的固定早餐，平均分給還沒記錄的午餐與晚餐 */
export function mealBudget(goals: DayGoals, logs: MealLog[], reserved: PartialMacros[]): Budget {
  const eaten = sumMacros(logs)
  const held = sumMacros(reserved)
  const kcal = goals.kcalGoal - eaten.kcal - held.kcal
  const actualProteinLeft = logs.some((l) => l.protein == null) ? null : goals.proteinGoal - eaten.protein
  const protein = actualProteinLeft == null ? null : actualProteinLeft - held.protein
  const meals = (['lunch', 'dinner'] as const).filter((m) => !logs.some((l) => l.meal === m))
  return {
    kcal, protein, actualProteinLeft, reservedKcal: held.kcal, meals,
    perMeal: meals.length && kcal > 0
      ? { kcal: kcal / meals.length, protein: protein == null ? null : Math.max(0, protein) / meals.length }
      : null,
  }
}

export function proteinText(n: number, actual: number | null) {
  if (actual == null) return ''
  if (actual <= 0) return '蛋白質已達標'
  if (n <= 0) return '預留後蛋白質足夠'
  return '蛋白質 ' + gramsLeft(n)
}

export function gramsLeft(n: number) {
  return n < 1 ? '不到 1 g' : Math.round(n) + ' g'
}
