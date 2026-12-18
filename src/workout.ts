import type { Exercise, PlanItem, WorkoutSession, WorkoutSet } from './db'

/** 內建的全身訓練範本；以動作名稱對應到動作資料庫 */
export const TEMPLATES: { key: string; title: string; items: [name: string, sets: number, reps: string][] }[] = [
  {
    key: 'A',
    title: '全身訓練 A',
    items: [
      ['腿推', 3, '10–12'],
      ['羅馬尼亞硬舉', 3, '10–12'],
      ['滑輪下拉', 3, '10–12'],
      ['機械式胸推', 3, '10–12'],
      ['啞鈴側平舉', 2, '12–15'],
      ['棒式', 2, '30 秒'],
    ],
  },
  {
    key: 'B',
    title: '全身訓練 B',
    items: [
      ['臀推', 3, '10–12'],
      ['高腳杯深蹲', 3, '10–12'],
      ['腿後勾', 2, '12–15'],
      ['坐姿划船', 3, '10–12'],
      ['上斜胸推', 3, '10–12'],
      ['死蟲式', 2, '每側 10'],
    ],
  },
]

export function templatePlan(key: string, exercises: Exercise[]): PlanItem[] {
  const t = TEMPLATES.find((x) => x.key === key)
  if (!t) return []
  return t.items.flatMap(([name, sets, reps]) => {
    const ex = exercises.find((e) => !e.archived && e.name === name)
    return ex ? [{ exerciseId: ex.id, sets, reps }] : []
  })
}

/** 依一次既有訓練的實際紀錄產生課表：動作順序與組數照舊 */
export function planFromSession(s: WorkoutSession): PlanItem[] {
  const plan: PlanItem[] = []
  for (const set of s.sets) {
    const item = plan.find((p) => p.exerciseId === set.exerciseId)
    if (item) item.sets += 1
    else plan.push({ exerciseId: set.exerciseId, sets: 1, reps: s.plan?.find((p) => p.exerciseId === set.exerciseId)?.reps ?? '' })
  }
  return plan
}

/** 同一動作在這次訓練之前最近一次的紀錄（sessions 需依日期新到舊排序） */
export function previousRecord(sessions: WorkoutSession[], current: WorkoutSession, exerciseId: number) {
  const prev = sessions.find(
    (s) => s.id !== current.id && s.date <= current.date && s.sets.some((x) => x.exerciseId === exerciseId),
  )
  return prev ? { date: prev.date, sets: prev.sets.filter((x) => x.exerciseId === exerciseId) } : null
}

/**
 * 雙重漸進法：每組都做到次數上限才加重，否則維持重量先把次數做滿。
 * 次數範圍不是純次數（例如「30 秒」）時不給建議。
 */
export function progressionHint(prevSets: WorkoutSet[], reps: string): string {
  if (!prevSets.length || /秒|分/.test(reps)) return ''
  const nums = reps.match(/\d+/g)?.map(Number) ?? []
  if (!nums.length) return ''
  const upper = Math.max(...nums)
  const rirs = prevSets.map((s) => s.rir).filter((x): x is number => x != null)
  if (prevSets.every((s) => s.reps >= upper)) {
    return rirs.length && Math.min(...rirs) <= 0
      ? `上次每組都做到 ${upper} 下但已力竭，這次先維持重量。`
      : `上次每組都做到 ${upper} 下，這次可小幅加重。`
  }
  return `上次還沒每組做到 ${upper} 下，先維持重量把次數做滿。`
}

/** 一次訓練中某個動作的組數摘要：各組相同時寫成「40 kg × 12 次 × 3 組」，否則逐組列出 */
export function setsText(sets: WorkoutSet[]): string {
  if (!sets.length) return ''
  const same = sets.every((s) => s.weight === sets[0].weight && s.reps === sets[0].reps)
  return same
    ? `${sets[0].weight} kg × ${sets[0].reps} 次 × ${sets.length} 組`
    : sets.map((s) => `${s.weight}kg×${s.reps}`).join('、')
}

/** 把一串組數依動作分組，保留第一次出現的順序 */
export function setsByExercise(sets: WorkoutSet[]): [exerciseId: number, sets: WorkoutSet[]][] {
  const out = new Map<number, WorkoutSet[]>()
  for (const s of sets) out.set(s.exerciseId, [...(out.get(s.exerciseId) ?? []), s])
  return [...out]
}

/** Epley 公式估計的最大肌力，只用來比較同一個動作前後的表現 */
export const e1rm = (weight: number, reps: number) => weight * (1 + Math.min(reps, 12) / 30)
