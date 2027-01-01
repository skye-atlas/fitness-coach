import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { BREAKFAST_GROUPS, db, type MealLog, type MealType } from './db'
import { useFoods } from './hooks'
import { foodMacros, parseYmd, recipeDetail, recipeMacros, sumMacros, unitOf, ZERO } from './nutrition'

/** 記住上次選的蛋製品／優格／水果，隔天預設沿用 */
const CHOICE_KEY = 'breakfast-choice'
/** 今天取消勾選（沒吃）的項目；只在當天有效，換頁再回來仍然記得 */
const SKIP_KEY = 'breakfast-skip'

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback
  } catch {
    return fallback
  }
}

/**
 * 今天的固定早餐：飲品依日期帶入，蛋製品／優格／水果每類當天擇一。
 * 首頁、日誌與分配試算共用，pending 只代表預定項目，不是已攝取。
 * @param logs 今天的飲食紀錄；還在讀取時是 undefined
 */
export function useBreakfast(today: string, logs: MealLog[] | undefined, skippedMeals: MealType[] = []) {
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
  // 整餐未食用只影響當天；固定早餐的配方與原先的勾選仍保留，方便取消時還原。
  const notEaten = !logged.length && skippedMeals.includes('breakfast')
  const options = useLiveQuery(() => db.breakfastOptions.toArray(), [])
  const [choice, setChoice] = useState(() => readJson<Record<string, number>>(CHOICE_KEY, {}))
  const [skipped, setSkipped] = useState(() => readJson<{ date: string; keys: Record<string, boolean> }>(SKIP_KEY, { date: today, keys: {} }))
  const skip = skipped.date === today ? skipped.keys : {}

  // 優先用記錄當時的欄位。舊版沒有 slot 的早餐才以當日配方比對。
  const loggedDrink = current?.find((l) => l.slot === 'drink')
    ?? logged.find((l) => recipe && !l.slot && l.recipeId === recipe.id)
  const drinkLogged = !!loggedDrink
  const drinkMacros = recipe ? recipeMacros(recipe, fmap) : null

  const extras = BREAKFAST_GROUPS.map((g) => {
    const opts = (options ?? []).filter((o) => o.group === g.key)
    const opt = opts.find((o) => o.id === choice[g.key]) ?? opts[0]
    return {
      ...g,
      opts,
      opt,
      logged: current?.find((l) => l.slot === g.key),
      m: opt ? foodMacros(fmap.get(opt.foodId), opt.grams) : ZERO,
    }
  }).filter((r) => r.opts.length > 0 || r.logged)

  const pending: Omit<MealLog, 'id'>[] = []
  if (!notEaten && recipe && drinkMacros && !drinkLogged && !skip.drink) {
    pending.push({
      date: today, meal: 'breakfast', slot: 'drink', name: recipe.name,
      detail: recipeDetail(recipe, fmap), recipeId: recipe.id, ...drinkMacros,
    })
  }
  for (const r of extras) {
    if (notEaten || r.logged || !r.opt || skip[r.key]) continue
    pending.push({
      date: today, meal: 'breakfast', slot: r.key, name: r.opt.name,
      detail: `${fmap.get(r.opt.foodId)?.name ?? '？'}${r.opt.grams}${unitOf(fmap.get(r.opt.foodId))}`, ...r.m,
    })
  }

  function choose(group: string, id: number) {
    const next = { ...choice, [group]: id }
    setChoice(next)
    localStorage.setItem(CHOICE_KEY, JSON.stringify(next))
  }

  function setEaten(key: string, eaten: boolean) {
    const next = { date: today, keys: { ...skip, [key]: !eaten } }
    setSkipped(next)
    localStorage.setItem(SKIP_KEY, JSON.stringify(next))
  }

  function releasePending() {
    const keys = { ...skip }
    for (const item of pending) if (item.slot) keys[item.slot] = true
    const next = { date: today, keys }
    setSkipped(next)
    localStorage.setItem(SKIP_KEY, JSON.stringify(next))
  }

  return {
    /** 資料載入時 pending 會偏少，完成後才能顯示與試算。 */
    ready: current !== undefined && recipe !== undefined && options !== undefined && (fmap.size > 0 || (!recipe && !options.length)),
    recipe, loggedDrink, drinkLogged, drinkMacros, extras, skip, pending, logged, fmap, notEaten,
    pendingTotal: sumMacros(pending),
    anyLogged: drinkLogged || extras.some((r) => r.logged),
    choose, setEaten, releasePending,
  }
}

export type Breakfast = ReturnType<typeof useBreakfast>
