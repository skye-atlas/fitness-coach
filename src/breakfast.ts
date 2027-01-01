import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db, type MealLog } from './db'
import type { NewMeal } from './meals'
import { useFoods } from './hooks'
import { parseYmd, recipeDetail, recipeMacros } from './nutrition'

const SKIP_KEY = 'breakfast-skip'

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}

// 舊版未填 slot 的早餐以當日配方比對。舊配菜仍屬於實際紀錄，不會再被排入早餐。
export function isBreakfastDrink(row: MealLog, recipeId?: number) {
  return row.meal === 'breakfast' && (row.slot === 'drink' || (!row.slot && recipeId != null && row.recipeId === recipeId))
}

export function useBreakfast(today: string, logs: MealLog[] | undefined) {
  const dayOfMonth = parseYmd(today).getDate()
  const { fmap } = useFoods()
  const schedule = useLiveQuery(async () => {
    const plan = await db.mealPlans.get(dayOfMonth)
    const recipe = plan ? ((await db.recipes.get(plan.recipeId)) ?? null) : null
    return { dayOfMonth, recipe }
  }, [dayOfMonth])
  // 換日時 useLiveQuery 可能暫時保留前一次查詢的結果。
  const recipe = schedule?.dayOfMonth === dayOfMonth ? schedule.recipe : undefined
  const current = logs?.every((l) => l.date === today) ? logs : undefined
  const logged = current?.filter((l) => l.meal === 'breakfast') ?? []
  const [skipped, setSkipped] = useState(() => readJson<{ date: string; keys: Record<string, boolean> }>(SKIP_KEY, { date: today, keys: {} }))
  const skip = skipped.date === today ? skipped.keys : {}

  const loggedDrink = logged.find(row => isBreakfastDrink(row, recipe?.id))
  const drinkMacros = recipe ? recipeMacros(recipe, fmap) : null
  const pendingDrink = recipe && drinkMacros && !loggedDrink && !skip.drink ? {
    date: today, meal: 'breakfast', slot: 'drink', name: recipe.name,
    detail: recipeDetail(recipe, fmap), recipeId: recipe.id, ...drinkMacros,
  } satisfies NewMeal : null

  function setDrinkIncluded(included: boolean) {
    const next = { date: today, keys: { ...skip, drink: !included } }
    setSkipped(next)
    localStorage.setItem(SKIP_KEY, JSON.stringify(next))
  }

  return {
    ready: current !== undefined && recipe !== undefined && (fmap.size > 0 || !recipe),
    recipe, loggedDrink, drinkMacros, pendingDrink, logged, fmap, setDrinkIncluded,
    hasMeals: !!current?.length,
  }
}

export type Breakfast = ReturnType<typeof useBreakfast>
