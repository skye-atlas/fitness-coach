import { useLiveQuery } from 'dexie-react-hooks'
import { useSyncExternalStore } from 'react'
import { isCardio } from './cardio'
import { db } from './db'
import { ymd } from './nutrition'

const LAST_EXPORT = 'fitness:last-export'
const REMIND_AFTER = 7

/** 與首頁連續紀錄共用。飲食只取日期索引，不讀取全部食材。 */
export function useActivityDates(): string[] {
  return useLiveQuery(async () => {
    const [meals, body, sessions, cardio] = await Promise.all([
      db.mealLogs.orderBy('date').uniqueKeys(), db.bodyLogs.toCollection().primaryKeys(),
      db.sessions.toArray(), db.cardioLogs.toArray(),
    ])
    return [...new Set([
      ...meals.map(String), ...body,
      ...sessions.filter(s => s.sets.length).map(s => s.date),
      ...cardio.filter(c => isCardio(c.activity)).map(c => c.date),
    ])]
  }, []) ?? []
}

// 只記這台裝置的匯出時間，不改備份格式，也不把匯入檔的日期當成本機匯出。
export function rememberExport(iso: string) {
  try {
    localStorage.setItem(LAST_EXPORT, iso)
    window.dispatchEvent(new Event(LAST_EXPORT))
    return true
  } catch {
    return false
  }
}

function readExport() {
  try {
    return localStorage.getItem(LAST_EXPORT)
  } catch {
    return null
  }
}

function subscribe(refresh: () => void) {
  window.addEventListener('storage', refresh)
  window.addEventListener(LAST_EXPORT, refresh)
  return () => {
    window.removeEventListener('storage', refresh)
    window.removeEventListener(LAST_EXPORT, refresh)
  }
}

export function useBackupStatus(today: string, activityDates: string[]) {
  const saved = useSyncExternalStore(subscribe, readExport)
  const date = saved ? new Date(saved) : null
  const lastDay = date && Number.isFinite(date.getTime()) && date.getTime() <= Date.now() ? ymd(date) : ''
  const pad = (n: number) => String(n).padStart(2, '0')
  const label = date && lastDay
    ? `上次匯出 ${lastDay} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    : '尚無匯出紀錄'
  const count = activityDates.filter(day => day > lastDay && day <= today).length
  return { label, due: count >= REMIND_AFTER, count }
}
