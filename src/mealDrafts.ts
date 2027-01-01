import { useEffect, useState } from 'react'

import type { MealType } from './db'

export type MealIntent = { editId: number } | { add: MealType } | { confirm: true }
export function currentMeal(): MealType {
  const hour = new Date().getHours()
  return hour < 10 ? 'breakfast' : hour < 15 ? 'lunch' : hour < 21 ? 'dinner' : 'snack'
}

// 草稿只活在目前分頁，重開頁面可接續，匯入備份時一併清除。
const PREFIX = 'fitness:meal-draft:'
export function clearMealDrafts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PREFIX)) sessionStorage.removeItem(key)
    }
  } catch { /* 瀏覽器停用暫存 */ }
}

export function useMealDraft<T>(id: string, initial: T, tab?: keyof T) {
  const key = PREFIX + id
  const [draft, setDraft] = useState<T>(() => {
    try {
      const saved = sessionStorage.getItem(key)
      return saved ? JSON.parse(saved) as T : initial
    } catch { return initial }
  })
  const [failed, setFailed] = useState(false)
  // 單純切換新增方式不視為草稿，輸入內容後才連同分頁一起保留。
  const dirty = JSON.stringify(draft) !== JSON.stringify(tab ? { ...initial, [tab]: draft[tab] } : initial)
  useEffect(() => {
    try {
      if (dirty) sessionStorage.setItem(key, JSON.stringify(draft))
      else sessionStorage.removeItem(key)
      setFailed(false)
    } catch { setFailed(true) }
  }, [key, draft, dirty])

  function clear() {
    try { sessionStorage.removeItem(key) } catch { /* 本次輸入只留在記憶體 */ }
    setDraft(initial)
  }
  return { draft, setDraft, dirty, failed, clear }
}
