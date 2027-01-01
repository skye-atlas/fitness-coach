import type { DayGoals } from './goals'
import { sumMacros, type PartialMacros } from './nutrition'
import type { MealLog, MealType } from './db'

export type MainMeal = 'lunch' | 'dinner'

/** 剩餘熱量太少時不再建議照數字分餐。 */
export const MIN_MEAL_KCAL = 250

export interface Budget {
  /** 扣除實際紀錄後的剩餘量。僅在試算時再扣除選定的餐點。 */
  kcal: number
  /** 只依實際紀錄計算，試算不能用來判定達標 */
  actualProteinLeft: number | null
  /** 剩餘蛋白質；有餐點沒填蛋白質時無法判斷，為 null */
  protein: number | null
  /** 納入試算的餐點熱量 */
  reservedKcal: number
  skippedMeals: MealType[]
  /** 尚未記錄、也未標記未食用的正餐 */
  meals: MainMeal[]
  /** 平均每餐參考量，正餐都記錄了或沒有剩餘熱量時為 null */
  perMeal: { kcal: number; protein: number | null } | null
}

/** 未記錄的餐點只在使用者主動試算時傳入，所有正式進度一律用實際紀錄。 */
export function mealBudget(goals: DayGoals, logs: MealLog[], reserved: PartialMacros[] = [], skippedMeals: MealType[] = []): Budget {
  const eaten = sumMacros(logs)
  const held = sumMacros(reserved)
  const kcal = goals.kcalGoal - eaten.kcal - held.kcal
  const actualProteinLeft = logs.some((l) => l.protein == null) ? null : goals.proteinGoal - eaten.protein
  const protein = actualProteinLeft == null || reserved.some((r) => r.protein == null) ? null : actualProteinLeft - held.protein
  const meals = (['lunch', 'dinner'] as const).filter((m) => !skippedMeals.includes(m) && !logs.some((l) => l.meal === m))
  return {
    kcal, protein, actualProteinLeft, reservedKcal: held.kcal, meals, skippedMeals,
    perMeal: meals.length && kcal > 0
      ? { kcal: kcal / meals.length, protein: protein == null ? null : Math.max(0, protein) / meals.length }
      : null,
  }
}

export function gramsLeft(n: number) {
  return n < 1 ? '不到 1 g' : Math.round(n) + ' g'
}
