import { useLiveQuery } from 'dexie-react-hooks'
import { ymd } from './nutrition'
import { useMemo, useEffect, useState } from 'react'
import { db, DEFAULT_SETTINGS, type Food, type Settings } from './db'

export function useSettings(): Settings {
  return useLiveQuery(() => db.settings.get('main'), []) ?? DEFAULT_SETTINGS
}

export function useFoods(): { foods: Food[]; fmap: Map<number, Food> } {
  const foods = useLiveQuery(() => db.foods.toArray(), [])
  return useMemo(() => {
    const list = foods ?? []
    return { foods: list, fmap: new Map(list.map((f) => [f.id, f])) }
  }, [foods])
}

// 背景分頁的計時器可能暫停，回到前景時也重新依本機日期校正。
export function useLocalDay() {
  const [day, setDay] = useState(() => ymd(new Date()))
  useEffect(() => {
    let timer: number
    function refresh() {
      const now = new Date()
      setDay(ymd(now))
      const midnight = new Date(now)
      midnight.setHours(24, 0, 0, 0)
      clearTimeout(timer)
      timer = window.setTimeout(refresh, midnight.getTime() - now.getTime() + 50)
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [day])
  return { day, refresh: () => setDay(ymd(new Date())) }
}
