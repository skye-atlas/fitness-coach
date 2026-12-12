import type { CardioLog, Exercise, WorkoutSession } from './db'
import { addDays } from './nutrition'

export interface CardioActivity {
  key: string
  label: string
  /** 是否記錄距離 */
  distance: boolean
  /** 有距離時的粗估係數（kcal / kg / km）；跑步約 1，步行約 0.5 */
  kcalPerKgKm?: number
  /** 沒有距離時以中等強度 MET 粗估 */
  met: number
}

export const CARDIO_ACTIVITIES: CardioActivity[] = [
  { key: 'run', label: '戶外慢跑', distance: true, kcalPerKgKm: 1, met: 8 },
  { key: 'treadmill', label: '跑步機', distance: true, kcalPerKgKm: 1, met: 8 },
  { key: 'walk', label: '快走', distance: true, kcalPerKgKm: 0.5, met: 4 },
  { key: 'bike', label: '單車／飛輪', distance: true, met: 6 },
  { key: 'elliptical', label: '橢圓機', distance: false, met: 5 },
  { key: 'rower', label: '划船機', distance: true, met: 6 },
  { key: 'stair', label: '登階機', distance: false, met: 7 },
  { key: 'swim', label: '游泳', distance: true, met: 6 },
  { key: 'mobility', label: '伸展／活動度', distance: false, met: 2.5 },
]

export function activityOf(key: string): CardioActivity {
  return CARDIO_ACTIVITIES.find((a) => a.key === key) ?? { key, label: key, distance: true, met: 5 }
}

type Entry = Pick<CardioLog, 'activity' | 'minutes' | 'distanceKm' | 'rpe'>

/** 配速（每公里幾分幾秒）；沒有距離時回傳空字串 */
export function pace(e: Entry): string {
  if (!e.distanceKm || !e.minutes) return ''
  const sec = Math.round((e.minutes * 60) / e.distanceKm)
  return `${Math.floor(sec / 60)}′${String(sec % 60).padStart(2, '0')}″`
}

export function speed(e: Entry): number | null {
  return e.distanceKm && e.minutes ? e.distanceKm / (e.minutes / 60) : null
}

/** 主觀訓練負荷 sRPE = 時間（分）× RPE */
export function sessionLoad(e: Entry): number | null {
  return e.rpe && e.minutes ? Math.round(e.minutes * e.rpe) : null
}

/**
 * 粗估能量消耗，只供參考。
 * 不會加回每日可攝取熱量：TDEE 校正是由體重趨勢反推，已經包含這些運動的消耗。
 */
export function estimateKcal(e: Entry, weightKg: number | undefined): number | null {
  if (!weightKg || !e.minutes) return null
  const a = activityOf(e.activity)
  if (a.kcalPerKgKm && e.distanceKm) return Math.round(a.kcalPerKgKm * weightKg * e.distanceKm)
  return Math.round(a.met * weightKg * (e.minutes / 60))
}

const LOWER_BODY = ['臀部', '股四頭肌', '腿後側']

/** 指定日期當天與前一天的下肢重訓組數，用來提醒不要接著排高強度跑步 */
export function recentLowerBodySets(sessions: WorkoutSession[], exercises: Exercise[], date: string): number {
  const muscle = new Map(exercises.map((x) => [x.id, x.muscle]))
  const from = addDays(date, -1)
  return sessions
    .filter((s) => s.date >= from && s.date <= date)
    .flatMap((s) => s.sets)
    .filter((set) => LOWER_BODY.includes(muscle.get(set.exerciseId) ?? '')).length
}

// 各項有氧對腿部的負擔係數：跑步、登階最高；單車、橢圓機、划船機中等；快走、游泳、伸展不計
const LEG_FACTOR: Record<string, number> = {
  run: 1, treadmill: 1, stair: 1,
  bike: 0.6, elliptical: 0.6, rower: 0.6,
  walk: 0, swim: 0, mobility: 0,
}

/** 腿部有氧負荷達到這個值，就視為腿需要恢復（約等於慢跑 30 分鐘、強度 5） */
export const LEG_CARDIO_THRESHOLD = 150

/**
 * 指定期間內有氧對腿部的負荷：時間 × 主觀強度 × 腿部係數的總和（沒填強度以 5 計）。
 * 同時回傳貢獻最大的那一筆，用來說明推薦理由。
 */
export function legCardioLoad(logs: CardioLog[], from: string, to: string): { load: number; top: CardioLog | null } {
  let load = 0
  let top: CardioLog | null = null
  let topLoad = 0
  for (const l of logs) {
    if (l.date < from || l.date > to) continue
    const x = l.minutes * (l.rpe ?? 5) * (LEG_FACTOR[l.activity] ?? 0.6)
    load += x
    if (x > topLoad) {
      topLoad = x
      top = l
    }
  }
  return { load: Math.round(load), top }
}
