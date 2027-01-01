import { activityOf, LEG_CARDIO_THRESHOLD, legCardioLoad } from './cardio'
import { NON_STRENGTH } from './data/exerciseLib'
import type { CardioLog, Exercise, PlanItem, WorkoutSession } from './db'
import { addDays } from './nutrition'
import { repTarget } from './workout'

/**
 * 規則式課表推薦。原則：
 * 1. 先決定今天的方向（全身／上半身／下半身），依據是近兩天與近 7 天的肌群組數。
 * 2. 課表由「動作模式」組成，每個模式從「我的動作」裡挑，不推薦你沒加入過、或設成「不自動排入課表」的動作；伸展與有氧類動作也不排。
 * 3. 同一模式優先選熟悉的動作，今天或昨天做過的排在其他候選之後。
 * 4. 不指定重量；重量由上次紀錄與雙重漸進法提示。
 */

export type Pattern = 'knee' | 'hip' | 'hpush' | 'hpull' | 'vpush' | 'vpull' | 'core' | 'accessory'

export const PATTERN_ZH: Record<Pattern, string> = {
  knee: '膝主導（蹲、推腿）',
  hip: '髖主導（臀推、硬舉）',
  hpush: '水平推（胸）',
  hpull: '水平拉（划船）',
  vpush: '垂直推（肩推）',
  vpull: '垂直拉（下拉）',
  core: '核心',
  accessory: '輔助動作',
}

// 以圖庫動作編號標記動作模式；沒列到的複合動作依肌群推斷，其餘視為輔助動作。
// 每一列的順序也是「沒有任何紀錄時」的預設優先順序：器材穩定、容易上手的排前面。
const BY_MEDIA: Record<string, Pattern> = Object.fromEntries(
  (
    [
      ['knee', 'Leg_Press Goblet_Squat Barbell_Squat Hack_Squat Smith_Machine_Squat Front_Barbell_Squat Bodyweight_Squat Dumbbell_Squat Plie_Dumbbell_Squat Dumbbell_Lunges Dumbbell_Rear_Lunge Dumbbell_Step_Ups Split_Squat_with_Dumbbells'],
      ['hip', 'Barbell_Hip_Thrust Barbell_Glute_Bridge Butt_Lift_Bridge Single_Leg_Glute_Bridge Pull_Through Romanian_Deadlift Stiff-Legged_Dumbbell_Deadlift Barbell_Deadlift Hyperextensions_Back_Extensions'],
      ['hpush', 'Machine_Bench_Press Leverage_Incline_Chest_Press Barbell_Bench_Press_-_Medium_Grip Smith_Machine_Bench_Press Dumbbell_Bench_Press Incline_Dumbbell_Press Pushups Incline_Push-Up'],
      ['hpull', 'Seated_Cable_Rows One-Arm_Dumbbell_Row Bent_Over_Barbell_Row Bent_Over_Two-Dumbbell_Row Inverted_Row'],
      ['vpush', 'Machine_Shoulder_Military_Press Dumbbell_Shoulder_Press Seated_Dumbbell_Press Arnold_Dumbbell_Press'],
      ['vpull', 'Wide-Grip_Lat_Pulldown Close-Grip_Front_Lat_Pulldown V-Bar_Pulldown Underhand_Cable_Pulldowns Band_Assisted_Pull-Up Pullups'],
      ['accessory', 'Leg_Extensions Lying_Leg_Curls Seated_Leg_Curl Ball_Leg_Curl Glute_Kickback One-Legged_Cable_Kickback Thigh_Abductor Thigh_Adductor Monster_Walk Straight-Arm_Pulldown Butterfly Dumbbell_Flyes Cable_Crossover Side_Lateral_Raise Front_Dumbbell_Raise Reverse_Flyes Reverse_Machine_Flyes Face_Pull'],
    ] as [Pattern, string][]
  ).flatMap(([p, ids]) => ids.split(' ').map((id) => [id, p])),
)

const DEFAULT_ORDER = new Map(Object.keys(BY_MEDIA).map((id, i) => [id, i]))

export function patternOf(e: Exercise): Pattern {
  if (e.muscle === '核心') return 'core'
  if (e.media && BY_MEDIA[e.media]) return BY_MEDIA[e.media]
  // 自訂或未標記的動作：手臂、小腿視為輔助，其餘依肌群給一個合理的預設
  switch (e.muscle) {
    case '股四頭肌': return 'knee'
    case '臀部': return 'hip'
    case '胸部': return 'hpush'
    case '背部': return 'hpull'
    default: return 'accessory'
  }
}

const LOWER = ['臀部', '股四頭肌', '腿後側', '小腿']
const UPPER = ['背部', '胸部', '肩部', '手臂']

export type Focus = 'full' | 'upper' | 'lower'
export const FOCUS_ZH: Record<Focus, string> = { full: '全身', upper: '上半身', lower: '下半身' }

type SlotSpec =
  | { kind: 'pattern'; pattern: Pattern }
  | { kind: 'pull' }
  | { kind: 'accessory'; muscles: string[] }

const P = (pattern: Pattern): SlotSpec => ({ kind: 'pattern', pattern })
const A = (...muscles: string[]): SlotSpec => ({ kind: 'accessory', muscles })

// 依重要性排序；可用時間越短，取越前面的幾格
const TEMPLATES: Record<Focus, SlotSpec[]> = {
  full: [P('knee'), P('hip'), P('hpush'), { kind: 'pull' }, P('core'), P('vpush'), A('腿後側', '肩部', '手臂')],
  upper: [P('hpush'), P('vpull'), P('hpull'), P('vpush'), A('肩部', '手臂'), P('core'), A('手臂', '肩部', '胸部')],
  lower: [P('knee'), P('hip'), A('腿後側', '臀部'), P('knee'), P('core'), P('hip'), A('小腿', '臀部', '股四頭肌')],
}

/** 每組含休息約 2.5 分鐘，另加 5 分鐘暖身 */
export const estimateMinutes = (plan: { sets: number }[]) => Math.round(5 + plan.reduce((s, p) => s + p.sets, 0) * 2.5)

const slotCount = (minutes: number) => (minutes <= 30 ? 4 : minutes <= 45 ? 5 : minutes <= 60 ? 6 : 7)

export interface Slot {
  label: string
  sets: number
  reps: string
  /** 依優先順序排列的候選動作，第一個是預設推薦 */
  candidates: Exercise[]
  why: string
}

export interface Recommendation {
  focus: Focus
  reason: string
  slots: Slot[]
  lastUsed: Map<number, string>
  /** 因為「我的動作」裡沒有對應動作而略過的項目 */
  skipped: string[]
  /** 減量課表：每個動作少一組、少排一個動作，重量不加 */
  light: boolean
}

/** 今天的狀態：使用者自己選的，系統無從得知 */
export type Condition = 'normal' | 'tired'

function muscleSets(sessions: WorkoutSession[], muscle: Map<number, string>, from: string, to: string) {
  const out = new Map<string, number>()
  for (const s of sessions) {
    if (s.date < from || s.date > to) continue
    for (const set of s.sets) {
      const m = muscle.get(set.exerciseId)
      if (m) out.set(m, (out.get(m) ?? 0) + 1)
    }
  }
  return out
}

const total = (m: Map<string, number>, keys: string[]) => keys.reduce((s, k) => s + (m.get(k) ?? 0), 0)

export function recommend(
  exercises: Exercise[],
  sessions: WorkoutSession[],
  today: string,
  wanted: Focus | 'auto',
  minutes: number,
  cardio: CardioLog[] = [],
  condition: Condition = 'normal',
): Recommendation {
  const muscle = new Map(exercises.map((e) => [e.id, e.muscle]))
  // 訓練量看含今天在內的最近 7 天；用週一歸零的話，週一會忘記週末才練過什麼
  const monday = addDays(today, -6)
  const week = muscleSets(sessions, muscle, monday, addDays(monday, 6))
  const recent = muscleSets(sessions, muscle, addDays(today, -1), today)
  const lowerWeek = total(week, LOWER), upperWeek = total(week, UPPER)
  const lowerRecent = total(recent, LOWER), upperRecent = total(recent, UPPER)

  // 有氧也算進腿部負荷：近兩天跑步、登階等達到門檻，就和做了大量下肢重訓一樣視為腿需要恢復
  const legCardio = legCardioLoad(cardio, addDays(today, -1), today)
  const cardioTired = legCardio.load >= LEG_CARDIO_THRESHOLD
  const cardioText = legCardio.top
    ? `${legCardio.top.date === today ? '今天' : '昨天'}${activityOf(legCardio.top.activity).label} ${legCardio.top.minutes} 分鐘`
    : ''
  const liftTired = lowerRecent >= 6
  const legsTired = liftTired || cardioTired
  const legsWhy =
    liftTired && cardioTired
      ? `這兩天已做了 ${lowerRecent} 組下肢，加上${cardioText}`
      : liftTired
        ? `這兩天已做了 ${lowerRecent} 組下肢`
        : cardioText

  // ── 1. 決定方向 ──
  let focus: Focus
  let reason: string
  // 上下半身這兩天都練很多時，不只在文字上建議減量，課表也真的減
  let light = condition === 'tired'
  if (wanted !== 'auto') {
    focus = wanted
    reason = `依你的選擇安排${FOCUS_ZH[focus]}訓練。`
    if (focus !== 'upper' && legsTired) reason += `提醒：${legsWhy}，腿還沒恢復的話建議改上半身。`
    if (focus !== 'lower' && upperRecent >= 6) reason += `提醒：這兩天已做了 ${upperRecent} 組上半身，還沒恢復的話建議改下半身。`
  } else if (legsTired && upperRecent >= 6) {
    focus = 'full'
    light = true
    reason = `${legsWhy}，上半身也做了 ${upperRecent} 組。今天比較適合休息或散步；仍要訓練的話，排了一份減量的全身課表。`
  } else if (legsTired) {
    focus = 'upper'
    reason = `${legsWhy}，今天安排上半身，讓腿部恢復。`
  } else if (upperRecent >= 6) {
    focus = 'lower'
    reason = `這兩天已做了 ${upperRecent} 組上半身，今天安排下半身。`
  } else if (lowerWeek - upperWeek >= 6) {
    focus = 'upper'
    reason = `近 7 天下肢 ${lowerWeek} 組、上半身 ${upperWeek} 組，今天補上半身。`
  } else if (upperWeek - lowerWeek >= 6) {
    focus = 'lower'
    reason = `近 7 天上半身 ${upperWeek} 組、下肢 ${lowerWeek} 組，今天補下半身。`
  } else {
    focus = 'full'
    reason =
      lowerWeek + upperWeek === 0
        ? '近 7 天還沒有重訓紀錄，安排全身訓練。'
        : `近 7 天上半身 ${upperWeek} 組、下肢 ${lowerWeek} 組，分布接近，安排全身訓練。`
  }

  if (light) {
    reason += condition === 'tired' ? '你選了今天比較累，' : ''
    reason += '這份是減量課表：每個動作少一組、少排一個動作，重量維持上次即可，不用加重。'
  }

  // ── 2. 依動作模式挑動作 ──
  const lastUsed = new Map<number, string>()
  for (const s of sessions) {
    if (s.date > today) continue
    for (const set of s.sets) {
      if (s.date > (lastUsed.get(set.exerciseId) ?? '')) lastUsed.set(set.exerciseId, s.date)
    }
  }
  // 最近兩天練過的動作仍可手動選回，沒有其他選擇時保留。
  const yesterday = addDays(today, -1)
  const repeated = (e: Exercise) => (lastUsed.get(e.id) ?? '') >= yesterday
  const rank = (e: Exercise) => DEFAULT_ORDER.get(e.media ?? '') ?? 999
  const byRecency = (list: Exercise[]) =>
    [...list].sort((a, b) => {
      const recent = Number(repeated(a)) - Number(repeated(b))
      const newer = (lastUsed.get(b.id) ?? '').localeCompare(lastUsed.get(a.id) ?? '')
      return recent || (repeated(a) ? -newer : newer) || rank(a) - rank(b)
    })
  const ofPattern = (p: Pattern) => byRecency(exercises.filter((e) => !e.archived && !e.noAuto && !NON_STRENGTH.has(e.media ?? '') && patternOf(e) === p))
  const patternSets = (p: Pattern) => {
    let n = 0
    for (const s of sessions) {
      if (s.date < monday || s.date > addDays(monday, 6)) continue
      for (const set of s.sets) {
        const e = exercises.find((x) => x.id === set.exerciseId)
        if (e && patternOf(e) === p) n += 1
      }
    }
    return n
  }

  const used = new Set<number>()
  const slots: Slot[] = []
  const skipped: string[] = []

  for (const spec of TEMPLATES[focus].slice(0, Math.max(3, slotCount(minutes) - (light ? 1 : 0)))) {
    let label: string
    let candidates: Exercise[]
    let why: string
    let sets = 3
    let reps = '10–12'

    if (spec.kind === 'pull') {
      const h = patternSets('hpull'), v = patternSets('vpull')
      const first: Pattern = h < v ? 'hpull' : 'vpull'
      const second: Pattern = first === 'hpull' ? 'vpull' : 'hpull'
      label = '拉（背部）'
      candidates = [...ofPattern(first), ...ofPattern(second)]
      why = `近 7 天划船 ${h} 組、下拉 ${v} 組。`
    } else if (spec.kind === 'accessory') {
      const order = [...spec.muscles].sort((a, b) => (week.get(a) ?? 0) - (week.get(b) ?? 0))
      const pool = ofPattern('accessory')
      candidates = order.flatMap((m) => pool.filter((e) => e.muscle === m))
      label = `輔助動作（${spec.muscles.join('、')}）`
      why = ''
      sets = 2
      reps = '12–15'
    } else {
      label = PATTERN_ZH[spec.pattern]
      candidates = ofPattern(spec.pattern)
      why = ''
      if (spec.pattern === 'core') sets = 2
    }

    candidates = candidates.filter((e) => !used.has(e.id)).sort((a, b) => Number(repeated(a)) - Number(repeated(b)))
    if (!candidates.length) {
      if (!skipped.includes(label)) skipped.push(label)
      continue
    }
    if (light) sets = Math.max(2, sets - 1)
    const pick = candidates[0]
    if (spec.kind === 'accessory') why = `近 7 天${pick.muscle} ${week.get(pick.muscle) ?? 0} 組。`
    const alternate = candidates.find(repeated)
    if (!repeated(pick) && alternate) {
      why += `${lastUsed.get(alternate.id) === today ? '今天' : '昨天'}練過${alternate.name}，這次先排${pick.name}。`
    }
    used.add(pick.id)
    slots.push({ label, sets, reps, candidates, why })
  }

  return { focus, reason, slots, skipped, light, lastUsed }
}

/** 核心動作的目標依動作而定：撐體類計時，其餘計次 */
export function repsFor(e: Exercise, slot: Slot): string {
  return repTarget(e, e.muscle === '核心' ? '12–15' : slot.reps)
}

/** 把推薦結果（含使用者換過的動作）轉成可以直接進訓練模式的課表 */
export function toPlan(slots: Slot[], chosen: Exercise[], light: boolean): PlanItem[] {
  return slots.map((s, i) => ({ exerciseId: chosen[i].id, sets: s.sets, reps: repsFor(chosen[i], s), light }))
}
