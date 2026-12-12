import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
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
