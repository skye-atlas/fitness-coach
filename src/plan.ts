import { isPositiveFinite, KCAL_PER_KG, r1 } from './nutrition'

/**
 * 目標規劃的計算。原則：
 * - 使用者只給個人資料、目標與速度，熱量與三大營養素由這裡推算。
 * - 公式估出來的 TDEE 誤差約 ±10%，只當起始值；累積紀錄後以體態頁的校正值為準。
 * - 安全下限寫死在這裡，不因為想快一點就突破。
 * - 運動次數是計畫目標，不進熱量公式：運動消耗已包含在 TDEE 裡，另外加會重複計算。
 */

export type Sex = 'female' | 'male'
export type Activity = 'sedentary' | 'light' | 'moderate' | 'active'
export type Pace = 'gentle' | 'standard'
export type GoalType = 'weight' | 'bodyFat'

/** 設定與每週回顧使用同一個起點說明。起始體重和熱量用同一份近期平均。 */
export function phasePreview(start: string, weight: number, target?: number) {
  return `新階段從 ${start} 起算。起始體重 ${r1(weight)} kg（近期平均），${target == null ? '不設目標體重' : `目標 ${r1(target)} kg`}。`
}

export const ACTIVITY: Record<Activity, { label: string; hint: string; factor: number }> = {
  sedentary: { label: '久坐', hint: '辦公為主，平常很少走動', factor: 1.2 },
  light: { label: '輕度活動', hint: '每週運動 1–3 次，或日常常走路', factor: 1.375 },
  moderate: { label: '中度活動', hint: '每週運動 3–5 次', factor: 1.55 },
  active: { label: '高度活動', hint: '幾乎每天運動，或工作需要大量勞動', factor: 1.725 },
}

/** 熱量赤字占 TDEE 的比例；上限 20% */
export const PACE: Record<Pace, { label: string; hint: string; deficit: number }> = {
  gentle: { label: '溫和', hint: '赤字約 10%，比較好維持', deficit: 0.1 },
  standard: { label: '標準', hint: '赤字約 15%', deficit: 0.15 },
}

export const MAX_DEFICIT = 0.2
/** 目標體脂率的下限：低於此值不提供規劃 */
export const MIN_BODY_FAT: Record<Sex, number> = { female: 21, male: 12 }
const MIN_BMI = 18.5
export const PROTEIN_PER_KG = 1.8 // 介於 1.6–2.2 g/kg
export const FAT_PER_KG = 0.8
/** 脂肪至少占熱量的比例（熱量夠時） */
export const FAT_KCAL_SHARE = 0.27

/** Mifflin-St Jeor 基礎代謝率 */
export function bmr(sex: Sex, age: number, heightCm: number, weightKg: number): number {
  return 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === 'male' ? 5 : -161)
}

export function bmi(heightCm: number, weightKg: number): number {
  return weightKg / (heightCm / 100) ** 2
}

/** 公式估算的 TDEE 與 ±10% 的範圍 */
export function estimateTdee(sex: Sex, age: number, heightCm: number, weightKg: number, activity: Activity) {
  const value = bmr(sex, age, heightCm, weightKg) * ACTIVITY[activity].factor
  return { value: Math.round(value / 10) * 10, low: Math.round((value * 0.9) / 10) * 10, high: Math.round((value * 1.1) / 10) * 10 }
}

export interface PlanInput {
  sex: Sex
  age: number
  heightCm: number
  weight: number
  bodyFat?: number
  tdee: number
  goalType: GoalType
  targetWeight?: number
  targetBodyFat?: number
  pace: Pace
  /** 維持體重或體態重組：熱量等於每日消耗，不必解釋為何沒有赤字 */
  hold?: boolean
}

export interface Plan {
  ok: boolean
  /** 無法規劃的原因（ok 為 false 時） */
  error?: string
  targetWeight: number
  targetBodyFat?: number
  kcal: number
  protein: number
  carbs: number
  fat: number
  deficit: number
  kgPerWeek: number
  weeks: number | null
  /** 需要讓使用者知道的假設與被套用的限制 */
  notes: string[]
}

const round5 = (n: number) => Math.round(n / 5) * 5

export function buildPlan(i: PlanInput): Plan {
  const fail = (error: string): Plan => ({
    ok: false, error, targetWeight: i.weight, kcal: 0, protein: 0, carbs: 0, fat: 0, deficit: 0, kgPerWeek: 0, weeks: null, notes: [],
  })
  if (!isPositiveFinite(i.tdee)) return fail('每日消耗必須大於 0 kcal。')
  const notes: string[] = []
  const base = bmr(i.sex, i.age, i.heightCm, i.weight)

  // ── 目標體重 ──
  let targetWeight: number
  let targetBodyFat: number | undefined
  if (i.goalType === 'bodyFat') {
    if (i.bodyFat == null) return fail('以體脂率為目標需要先在體態頁記錄目前的體脂率。')
    if (!i.targetBodyFat || i.targetBodyFat >= 100) return fail('請輸入小於 100% 的目標體脂率。')
    if (i.targetBodyFat < MIN_BODY_FAT[i.sex]) return fail(`目標體脂率低於 ${MIN_BODY_FAT[i.sex]}% 不提供規劃，過低的體脂可能影響健康。`)
    targetBodyFat = i.targetBodyFat
    const lean = i.weight * (1 - i.bodyFat / 100)
    targetWeight = lean / (1 - targetBodyFat / 100)
    notes.push(`目標體重 ${targetWeight.toFixed(1)} kg 是假設去脂體重維持 ${lean.toFixed(1)} kg 推算的；體脂計誤差可達數個百分點，這個數字只是參考。`)
  } else {
    if (!i.targetWeight) return fail('請輸入目標體重。')
    targetWeight = i.targetWeight
  }
  if (!isPositiveFinite(targetWeight)) return fail('目標體重必須是有效的正數。')
  if (bmi(i.heightCm, targetWeight) < MIN_BMI) {
    return fail(`目標體重 ${targetWeight.toFixed(1)} kg 的 BMI 低於 ${MIN_BMI}，屬於過輕，不提供規劃。`)
  }

  // ── 熱量 ──
  const toLose = i.weight - targetWeight
  let kcal: number
  if (toLose <= 0.2) {
    kcal = i.tdee
    if (!i.hold) notes.push('目前體重已達到或低於目標，熱量設為維持體重。')
    if (kcal < base) {
      kcal = base
      notes.push(`每日消耗低於基礎代謝（約 ${Math.round(base)} kcal），熱量先用基礎代謝。請核對每日消耗是否合理。`)
    }
  } else {
    kcal = i.tdee * (1 - Math.min(PACE[i.pace].deficit, MAX_DEFICIT))
    if (kcal < base) {
      kcal = base
      notes.push(`依所選速度算出的熱量低於基礎代謝（約 ${Math.round(base)} kcal），已調高到基礎代謝，進度會比較慢。`)
    }
  }
  kcal = Math.round(kcal / 10) * 10
  if (!isPositiveFinite(kcal)) return fail('每日熱量必須大於 0 kcal。')

  // ── 三大營養素：蛋白質與脂肪依體重，剩下的給碳水 ──
  const protein = round5(i.weight * PROTEIN_PER_KG)
  let fat = round5(Math.max(i.weight * FAT_PER_KG, (kcal * FAT_KCAL_SHARE) / 9))
  let carbs = Math.round((kcal - protein * 4 - fat * 9) / 4)
  if (carbs < 80) {
    // 熱量很低時先把脂肪降回下限，讓碳水不至於太少
    fat = round5(i.weight * FAT_PER_KG)
    carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4))
  }

  const deficit = Math.max(0, i.tdee - kcal)
  const kgPerWeek = (deficit * 7) / KCAL_PER_KG
  const weeks = toLose > 0.2 && deficit > 0 ? Math.ceil((toLose * KCAL_PER_KG) / (deficit * 7)) : null
  if (toLose > 0.2 && deficit < 50) notes.push('目前的每日消耗估算和基礎代謝太接近，幾乎沒有赤字空間；增加日常活動量會比再少吃有效。')
  if (weeks != null) notes.push('達成時間是線性估算，實際通常比較慢，也會受水分與生理週期影響。')

  return { ok: true, targetWeight, targetBodyFat, kcal, protein, carbs, fat, deficit, kgPerWeek, weeks, notes }
}

/** 各活動量等級大約對應每週幾次運動；用來檢查和運動安排是否矛盾 */
const ACTIVITY_SESSIONS: Record<Activity, [min: number, max: number]> = {
  sedentary: [0, 1], light: [1, 3], moderate: [3, 5], active: [5, 7],
}

/**
 * 運動安排的提醒。運動次數不進熱量公式（每日消耗已由活動量涵蓋），所以這裡只提醒、不改數字：
 * - 活動量和安排的運動量差太多時，每日消耗的估算可能偏高或偏低。
 * - 減脂期間肌力訓練太少，流失的體重裡肌肉的比例會比較高。
 * @param cardioMinutes 每週有氧分鐘數，以 45 分鐘折算一次運動
 */
export function exerciseNotes(activity: Activity | undefined, strength: number, cardioMinutes: number, losing: boolean): string[] {
  const out: string[] = []
  if (activity) {
    const sessions = strength + cardioMinutes / 45
    const [min, max] = ACTIVITY_SESSIONS[activity]
    const text = `每週肌力 ${strength} 天、有氧 ${cardioMinutes} 分鐘`
    if (sessions > max + 1) {
      out.push(`你安排的運動（${text}）比活動量「${ACTIVITY[activity].label}」描述的多，每日消耗可能被低估。如果這是你已經維持一陣子的運動量，活動量可以選高一級；如果是接下來才要開始，先不用調，照計畫執行兩到四週後，用體態頁「依紀錄推算」的數值校正會比較準。`)
    } else if (sessions < min - 1) {
      out.push(`活動量選了「${ACTIVITY[activity].label}」，但安排的運動（${text}）比較少。除非工作本身需要大量勞動，否則每日消耗可能被高估，建議把活動量選低一級。`)
    }
  }
  if (losing && strength <= 1) {
    out.push('每週只安排 1 天肌力訓練：體重一樣會降，但減掉的重量裡肌肉的比例可能比較高。時間允許的話，建議至少 2 天。')
  }
  return out
}

export const macroKcal = (protein: number, carbs: number, fat: number) => protein * 4 + carbs * 4 + fat * 9

/**
 * 手動輸入的目標數值是否超出「規劃目標」會套用的限制。
 * 回傳需要讓使用者確認的警告；不擋下儲存，因為有時是照營養師給的數字填。
 * @param base 基礎代謝；個人資料或體重不齊時為 undefined，該項檢查就略過
 */
export function manualWarnings(v: { kcal: number; protein: number; carbs: number; fat: number; tdee: number }, base: number | undefined, weight: number | undefined): string[] {
  const out: string[] = []
  if (base != null && v.kcal < Math.round(base)) out.push(`每日熱量 ${v.kcal} kcal 低於你的基礎代謝（約 ${Math.round(base)} kcal）。`)
  if (v.tdee > 0 && v.kcal < v.tdee * (1 - MAX_DEFICIT)) {
    out.push(`每日熱量比每日消耗少了 ${Math.round((1 - v.kcal / v.tdee) * 100)}%，超過兩成的上限。`)
  }
  if (weight != null && v.fat < weight * FAT_PER_KG - 2.5) out.push(`脂肪 ${v.fat} g 低於每公斤體重 ${FAT_PER_KG} g（約 ${Math.round(weight * FAT_PER_KG)} g）。`)
  if (Math.abs(macroKcal(v.protein, v.carbs, v.fat) - v.kcal) > 50) {
    out.push(`三大營養素合計 ${macroKcal(v.protein, v.carbs, v.fat)} kcal，和每日熱量 ${v.kcal} kcal 差超過 50 kcal。`)
  }
  return out
}

export interface Milestone {
  weight: number
  label: string
  reached: boolean
}

/** 從起始體重到目標體重，每 1 公斤一個里程碑，以 7 日平均體重判斷是否達成 */
export function milestones(startWeight: number, targetWeight: number, current: number | undefined): Milestone[] {
  if (!(startWeight > targetWeight)) return []
  const out: Milestone[] = []
  for (let w = Math.ceil(startWeight) - 1; w > targetWeight + 0.3; w -= 1) {
    out.push({ weight: w, label: `${w} kg`, reached: current != null && current <= w })
  }
  out.push({ weight: targetWeight, label: `${targetWeight.toFixed(1)} kg（目標）`, reached: current != null && current <= targetWeight })
  return out
}
