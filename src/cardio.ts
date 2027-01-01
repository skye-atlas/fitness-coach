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
  /** 配速的習慣單位：每公里（預設）、划船每 500 公尺、游泳每 100 公尺；單車只看平均速度 */
  paceUnit?: 'km' | '500m' | '100m' | 'none'
  /** 距離輸入與顯示用公尺（資料仍以公里儲存） */
  meters?: boolean
  /** 伸展這類恢復活動可以記錄，但不計入有氧目標與訓練負荷 */
  recovery?: boolean
}

export const CARDIO_ACTIVITIES: CardioActivity[] = [
  { key: 'treadmill', label: '跑步機', fields: ['speed', 'incline', 'distance'], met: 6 },
  { key: 'run', label: '戶外慢跑', fields: ['distance'], met: 8 },
  { key: 'walk', label: '快走', fields: ['distance'], met: 4 },
  { key: 'hike', label: '登山健行', fields: ['distance'], met: 6 },
  { key: 'bike', label: '單車／飛輪', fields: ['level', 'distance'], met: 6, paceUnit: 'none' },
  { key: 'elliptical', label: '橢圓機', fields: ['level'], met: 5 },
  { key: 'stair', label: '登階機', fields: ['level'], met: 7 },
  { key: 'rower', label: '划船機', fields: ['distance'], met: 6, paceUnit: '500m', meters: true },
  { key: 'swim', label: '游泳', fields: ['distance'], met: 6, paceUnit: '100m', meters: true },
  { key: 'tennis', label: '網球', fields: [], met: 7 },
  { key: 'jumprope', label: '跳繩', fields: [], met: 10 },
  { key: 'hiit', label: 'HIIT 間歇', fields: [], met: 8 },
  { key: 'mobility', label: '伸展／活動度', fields: [], met: 2.5, recovery: true },
]

export function activityOf(key: string): CardioActivity {
  return CARDIO_ACTIVITIES.find((a) => a.key === key) ?? { key, label: key, fields: ['distance'], met: 5 }
}

/** 是否計入有氧目標與訓練負荷（伸展／活動度不算） */
export const isCardio = (activity: string) => !activityOf(activity).recovery

type Entry = Pick<CardioLog, 'activity' | 'minutes' | 'distanceKm' | 'rpe' | 'speedKmh' | 'inclinePct' | 'level'>

/** 距離：有填就用填的；跑步機沒填時由速度 × 時間帶出（中途調過速度請直接填機台顯示的總距離） */
export function distanceOf(e: Entry): number | undefined {
  if (e.distanceKm) return e.distanceKm
  return e.speedKmh && e.minutes ? (e.speedKmh * e.minutes) / 60 : undefined
}

/**
 * 是否有「實際距離」：有填距離，而且不是由設定速度 × 時間帶出來的估算值。
 * 存檔時沒填距離會把估算值寫進去，所以要用差距來分辨。
 */
export function hasActualDistance(e: Entry): boolean {
  if (!e.distanceKm || !e.minutes) return false
  if (!e.speedKmh) return true
  return Math.abs(e.distanceKm - (e.speedKmh * e.minutes) / 60) > 0.01
}

/** 平均速度 km/h：有實際距離就用時間 ÷ 距離反推（中途調過速度也準），否則用設定的速度 */
export function speed(e: Entry): number | null {
  if (hasActualDistance(e)) return e.distanceKm! / (e.minutes / 60)
  return e.speedKmh || null
}

const mmss = (sec: number) => `${Math.floor(sec / 60)}′${String(sec % 60).padStart(2, '0')}″`

/** 配速，單位依項目而定（/km、/500m、/100m）；算不出來或該項目不看配速時 text 為空字串 */
export function paceOf(e: Entry): { text: string; unit: string } {
  const unit = activityOf(e.activity).paceUnit ?? 'km'
  const kmh = speed(e)
  if (!kmh || unit === 'none') return { text: '', unit: '' }
  const km = unit === '500m' ? 0.5 : unit === '100m' ? 0.1 : 1
  return { text: mmss(Math.round((3600 / kmh) * km)), unit: `/${unit}` }
}

/** 距離的顯示文字：划船、游泳用公尺，其餘用公里 */
export function distanceText(activity: string, km: number): string {
  return activityOf(activity).meters ? `${Math.round(km * 1000)} m` : `${Math.round(km * 10) / 10} km`
}

/** 主觀訓練負荷 sRPE = 時間（分）× RPE */
export function sessionLoad(e: Entry): number | null {
  return isCardio(e.activity) && e.rpe && e.minutes ? Math.round(e.minutes * e.rpe) : null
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
 * 跑步、登階、跳繩最高；單車、橢圓機、划船機、網球與陡坡走路中等；平地或緩坡走路、游泳、伸展不計。
 */
export function legFactor(e: Entry): number {
  const gait = gaitOf(e)
  if (gait === 'run') return 1
  if (gait === 'walk') return (e.inclinePct ?? 0) >= STEEP_INCLINE_PCT ? 0.6 : 0
  if (e.activity === 'stair' || e.activity === 'jumprope') return 1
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

/** 同一個項目、同樣的速度／坡度／阻力視為「同樣的設定」；時長另外比，見 SAME_MINUTES */
const settingKey = (e: Entry) => [e.activity, e.speedKmh ?? '', e.inclinePct ?? 0, e.level ?? ''].join('|')

/** 時長相差在這個範圍內才拿來比較：15 分鐘覺得輕鬆，不代表同樣設定做 30 分鐘也輕鬆 */
const SAME_MINUTES = 5

// 跑步機可能中途調速。除機台設定外，還需核對實際均速，避免把強度不同的紀錄當成相同表現。
function comparableEffort(a: Entry, b: Entry) {
  if (settingKey(a) !== settingKey(b) || Math.abs(a.minutes - b.minutes) > SAME_MINUTES) return false
  const { fields } = activityOf(a.activity)
  if (fields.includes('level') && a.level == null) return false
  if (!fields.includes('distance')) return true
  const x = speed(a), y = speed(b)
  if (x == null || y == null) return a.level != null && x === y
  return x.toFixed(1) === y.toFixed(1)
}

/** 以最新一筆為基準。心率與主觀強度看相近負荷，距離只比較相同時長且有實測值的紀錄。 */
export function cardioComparison(logs: CardioLog[], activity: string, today: string) {
  const list = logs.filter(l => l.activity === activity && l.date <= today && l.minutes > 0)
  const latest = list[0]
  if (!latest || !isCardio(activity)) return null
  const earlier = list.filter(l => l.date < latest.date)
  const similar = earlier.filter(l => comparableEffort(l, latest))
  const heart = latest.avgHr ? similar.find(l => l.avgHr) : undefined
  const effort = latest.rpe ? similar.find(l => l.rpe) : undefined
  const distance = hasActualDistance(latest) ? earlier.find(l => l.minutes === latest.minutes
    && settingKey(l) === settingKey(latest) && hasActualDistance(l)) : undefined
  return { latest, heart, effort, distance }
}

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
 * 連續兩次同樣設定、時長相近都覺得輕鬆（RPE 4 以下）就建議小幅調高，一次只動一項；最近一次覺得吃力（7 以上）就建議維持。
 * @param logs 依日期新到舊排序
 */
export function cardioAdvice(logs: CardioLog[], draft: Entry, date: string): CardioAdvice {
  // 日誌只存日期，無法確立同日先後。補登也只比較早於所選日期的有效紀錄。
  const same = logs.filter((l) => l.date < date && Number.isFinite(l.minutes) && l.minutes > 0
    && comparableEffort(draft, l))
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
