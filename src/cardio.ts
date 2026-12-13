import type { CardioLog, Exercise, WorkoutSession } from './db'
import { addDays } from './nutrition'

/** 表單上可填的設定欄位；每個項目只顯示機台或實際情境會有的那幾個 */
export type CardioField = 'speed' | 'incline' | 'level' | 'distance'

export interface CardioActivity {
  key: string
  label: string
  fields: CardioField[]
  /** 沒有速度資料時，以中等強度 MET 粗估消耗 */
  met: number
}

export const CARDIO_ACTIVITIES: CardioActivity[] = [
  { key: 'treadmill', label: '跑步機', fields: ['speed', 'incline', 'distance'], met: 6 },
  { key: 'run', label: '戶外慢跑', fields: ['distance'], met: 8 },
  { key: 'walk', label: '快走', fields: ['distance'], met: 4 },
  { key: 'bike', label: '單車／飛輪', fields: ['level', 'distance'], met: 6 },
  { key: 'elliptical', label: '橢圓機', fields: ['level'], met: 5 },
  { key: 'stair', label: '登階機', fields: ['level'], met: 7 },
  { key: 'rower', label: '划船機', fields: ['distance'], met: 6 },
  { key: 'swim', label: '游泳', fields: ['distance'], met: 6 },
  { key: 'mobility', label: '伸展／活動度', fields: [], met: 2.5 },
]

export function activityOf(key: string): CardioActivity {
  return CARDIO_ACTIVITIES.find((a) => a.key === key) ?? { key, label: key, fields: ['distance'], met: 5 }
}

type Entry = Pick<CardioLog, 'activity' | 'minutes' | 'distanceKm' | 'rpe' | 'speedKmh' | 'inclinePct' | 'level'>

/** 距離：有填就用填的；跑步機沒填時由速度 × 時間帶出（中途調過速度請直接填機台顯示的總距離） */
export function distanceOf(e: Entry): number | undefined {
  if (e.distanceKm) return e.distanceKm
  return e.speedKmh && e.minutes ? (e.speedKmh * e.minutes) / 60 : undefined
}

/** 平均速度 km/h：優先用設定的速度，否則由距離與時間反推 */
export function speed(e: Entry): number | null {
  if (e.speedKmh) return e.speedKmh
  return e.distanceKm && e.minutes ? e.distanceKm / (e.minutes / 60) : null
}

/** 配速（每公里幾分幾秒）；算不出來時回傳空字串 */
export function pace(e: Entry): string {
  const kmh = speed(e)
  if (!kmh) return ''
  const sec = Math.round(3600 / kmh)
  return `${Math.floor(sec / 60)}′${String(sec % 60).padStart(2, '0')}″`
}

/** 主觀訓練負荷 sRPE = 時間（分）× RPE */
export function sessionLoad(e: Entry): number | null {
  return e.rpe && e.minutes ? Math.round(e.minutes * e.rpe) : null
}

/** 低於這個時速視為走路，否則視為跑步 */
const RUN_SPEED_KMH = 6.5

/** 走或跑；不是步行／跑步類的項目回傳 null。跑步機沒有速度資料時保守地當成跑步 */
export function gaitOf(e: Entry): 'walk' | 'run' | null {
  if (e.activity === 'walk') return 'walk'
  if (e.activity === 'run') return 'run'
  if (e.activity !== 'treadmill') return null
  const kmh = speed(e)
  return kmh != null && kmh < RUN_SPEED_KMH ? 'walk' : 'run'
}

/**
 * 粗估能量消耗，只供參考。
 * 走路與跑步用 ACSM 代謝公式，會把速度和坡度算進去；其餘項目用 MET。
 * 不會加回每日可攝取熱量：TDEE 校正是由體重趨勢反推，已經包含這些運動的消耗。
 */
export function estimateKcal(e: Entry, weightKg: number | undefined): number | null {
  if (!weightKg || !e.minutes) return null
  const gait = gaitOf(e)
  const kmh = speed(e)
  if (gait && kmh) {
    const v = (kmh * 1000) / 60 // 公尺／分
    const grade = (e.inclinePct ?? 0) / 100
    // 攝氧量 ml/kg/min：走路 3.5 + 0.1v + 1.8v×坡度；跑步 3.5 + 0.2v + 0.9v×坡度
    const vo2 = gait === 'walk' ? 3.5 + 0.1 * v + 1.8 * v * grade : 3.5 + 0.2 * v + 0.9 * v * grade
    return Math.round(((vo2 * weightKg) / 200) * e.minutes)
  }
  return Math.round(activityOf(e.activity).met * weightKg * (e.minutes / 60))
}

/** 這筆紀錄的設定摘要，例如「4 km/h · 坡度 5%」 */
export function settingText(e: Entry): string {
  return [
    e.speedKmh && `${e.speedKmh} km/h`,
    e.inclinePct != null && e.inclinePct > 0 && `坡度 ${e.inclinePct}%`,
    e.level != null && e.level > 0 && `阻力 ${e.level}`,
  ].filter(Boolean).join(' · ')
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

/** 坡度達到這個值的走路，腿部負擔比照登階類的中等負擔 */
const STEEP_INCLINE_PCT = 8

/**
 * 這筆有氧對腿部的負擔係數。
 * 跑步、登階最高；單車、橢圓機、划船機與陡坡走路中等；平地或緩坡走路、游泳、伸展不計。
 */
export function legFactor(e: Entry): number {
  const gait = gaitOf(e)
  if (gait === 'run') return 1
  if (gait === 'walk') return (e.inclinePct ?? 0) >= STEEP_INCLINE_PCT ? 0.6 : 0
  if (e.activity === 'stair') return 1
  if (e.activity === 'swim' || e.activity === 'mobility') return 0
  return 0.6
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
    const x = l.minutes * (l.rpe ?? 5) * legFactor(l)
    load += x
    if (x > topLoad) {
      topLoad = x
      top = l
    }
  }
  return { load: Math.round(load), top }
}

// ── 與上次比較、漸進建議 ─────────────────────────────────

/** 同一個項目、同樣的速度／坡度／阻力視為「同樣的設定」（時間長短不算） */
const settingKey = (e: Entry) => [e.activity, e.speedKmh ?? '', e.inclinePct ?? 0, e.level ?? ''].join('|')

export interface CardioAdvice {
  /** 上一次同樣設定的紀錄 */
  prev: CardioLog | null
  /** 這個設定總共做過幾次 */
  times: number
  /** 下一步建議；沒有足夠資料時為空字串 */
  advice: string
}

/**
 * 有氧的進步不是加重量，而是同樣的設定變輕鬆。
 * 連續兩次同樣設定都覺得輕鬆（RPE 4 以下）就建議小幅調高，一次只動一項；最近一次覺得吃力（7 以上）就建議維持。
 * @param logs 依日期新到舊排序
 */
export function cardioAdvice(logs: CardioLog[], draft: Entry): CardioAdvice {
  const key = settingKey(draft)
  const same = logs.filter((l) => settingKey(l) === key)
  const prev = same[0] ?? null
  let advice = ''
  if (prev?.rpe != null) {
    if (prev.rpe >= 7) {
      advice = '上次這個設定覺得吃力，先維持，等變輕鬆再調高。'
    } else if (same.length >= 2 && same[1].rpe != null && prev.rpe <= 4 && same[1].rpe <= 4) {
      const options = ['時間加 5 分鐘']
      if (draft.speedKmh) options.push('坡度加 1%', '速度加 0.2 km/h')
      else if (draft.level) options.push('阻力加 1 級')
      advice = `連續兩次這個設定都覺得輕鬆，可以小幅調高，一次只動一項：${options.join('、')}。`
    }
  }
  return { prev, times: same.length, advice }
}
