import { useEffect, useState } from 'react'

import type { MealLog, MealType } from './db'
import { groupDishes, type Dish } from './dishes'
import type { ImportDraft } from './importDishes'

export const MEAL_LABEL: Record<MealType, string> = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '點心' }
export type DraftIntent = { editId: number } | { add: MealType; replace?: Dish }
export type MealIntent = DraftIntent | { confirm: true }
export type MealDraftInfo = { id: string; meal: MealType; detail: string; intent: DraftIntent; updated: number }
export function currentMeal(): MealType {
  const hour = new Date().getHours()
  return hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 21 ? 'dinner' : 'snack'
}

// 草稿只活在目前分頁，重開頁面可接續，匯入備份時一併清除。
const PREFIX = 'fitness:meal-draft:'

function readDraft(key: string) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    const { __updated = 0, ...draft } = value
    return { draft, updated: Number(__updated) || 0 }
  } catch { return }
}

// 舊草稿沒有時間戳記，仍依原本的 key 讀取。編輯、取代要能對應到原本那一餐才顯示。
export function mealDrafts(date: string, logs: MealLog[]): MealDraftInfo[] {
  const result: MealDraftInfo[] = []
  let keys: string[]
  try { keys = Object.keys(sessionStorage) } catch { return result }
  for (const key of keys) {
    if (!key.startsWith(PREFIX)) continue
    const id = key.slice(PREFIX.length)
    const saved = readDraft(key)
    if (!saved) continue
    const { draft, updated } = saved
    if (id.startsWith('edit:')) {
      const row = logs.find(l => l.date === date && id === 'edit:' + l.id)
      if (row && draft.typed) result.push({ id, meal: row.meal, intent: { editId: row.id }, detail: '修改' + row.name, updated })
      continue
    }
    let intent: Extract<DraftIntent, { add: MealType }>
    if (id.startsWith('replace:')) {
      const ids = id.slice(8).split(',').map(Number)
      const rows = ids.map(n => logs.find(l => l.date === date && l.id === n)).filter((r): r is MealLog => !!r)
      const first = rows[0]
      if (!first || ids.length !== rows.length || rows.some(r => r.meal !== first.meal || r.source !== 'ai' || r.slot)) continue
      const dishes = groupDishes(logs.filter(l => l.meal === first.meal && l.date === date))
        .filter(d => d.items.some(r => ids.includes(r.id)))
      if (dishes.some(d => d.items.some(r => !ids.includes(r.id)))) continue
      if (dishes.length > 1 && (!first.importId || rows.some(r => r.importId !== first.importId))) continue
      intent = { add: first.meal, replace: { name: dishes.map(d => d.name).join('、'), items: rows } }
    } else {
      const meal = (Object.keys(MEAL_LABEL) as MealType[]).find(m => id === 'add:' + date + ':' + m)
      if (!meal) continue
      intent = { add: meal }
    }
    const ai = draft.ai as ImportDraft | undefined
    if (!ai || !Array.isArray(ai.rows)) continue
    const detail = intent.replace ? '取代' + intent.replace.name
      : draft.mode === 'manual' ? String(draft.name ?? '').trim() || '手動輸入'
      : draft.mode === 'recipe' ? '從食譜' : draft.mode === 'food' ? '從食材庫'
      : ai.dishes?.length ? ai.dishes.length + ' 道料理' : ai.rows.length ? ai.rows.length + ' 項食材' : 'AI 匯入'
    result.push({ id, meal: intent.add, detail, intent, updated })
  }
  return result.sort((a, b) => b.updated - a.updated)
}

export function clearMealDrafts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PREFIX)) sessionStorage.removeItem(key)
    }
  } catch { /* 瀏覽器停用暫存 */ }
}

export function useMealDraft<T>(id: string, initial: T, tab?: keyof T) {
  const key = PREFIX + id
  const [draft, setDraft] = useState<T>(() => ({ ...initial, ...readDraft(key)?.draft }))
  const [failed, setFailed] = useState(false)
  // 單純切換新增方式不視為草稿，輸入內容後才連同分頁一起保留。
  const dirty = JSON.stringify(draft) !== JSON.stringify(tab ? { ...initial, [tab]: draft[tab] } : initial)
  useEffect(() => {
    try {
      if (dirty) {
        // 僅變更內容才更新順序，避免瀏覽舊草稿就壓過正在編輯的那一份。
        if (JSON.stringify(readDraft(key)?.draft) !== JSON.stringify(draft)) {
          sessionStorage.setItem(key, JSON.stringify({ ...draft, __updated: performance.timeOrigin + performance.now() }))
        }
      } else sessionStorage.removeItem(key)
      setFailed(false)
    } catch { setFailed(true) }
  }, [key, draft, dirty])

  function clear() {
    try { sessionStorage.removeItem(key) } catch { /* 本次輸入只留在記憶體 */ }
    setDraft(initial)
  }
  return { draft, setDraft, dirty, failed, clear }
}
