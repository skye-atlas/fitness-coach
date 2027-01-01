import { db, type Exercise, type PlanItem, type WorkoutSession, type WorkoutSet } from './db'

// 舊版內建棒式沒有 timed。新輸入預設以秒計，舊組數仍按原有的旗標解讀。
export const isPlank = (e: Exercise) => e.media === 'Plank' || e.name === '棒式'
export const isTimed = (e?: Exercise) => e?.timed ?? (!!e && isPlank(e))
export const sameUnit = (s: WorkoutSet, e: Exercise) => (s.timed ?? !!e.timed) === isTimed(e)
export const defaultReps = (e: Exercise) => isTimed(e) ? (isPlank(e) ? 30 : 20) : 10

/** 換動作或切換計量單位後，避免把次數目標當秒數帶入（或反過來）。 */
export function repTarget(e: Exercise, target: string): string {
  if (isTimed(e)) return target.includes('秒') ? target : isPlank(e) ? '30 秒' : '20–30 秒'
  return target.includes('秒') ? '10–12' : target
}

/** 先固定舊組數當時的單位，之後改動作時不回溯修改歷史。 */
export async function changeTiming(e: Exercise, timed: boolean) {
  await db.transaction('rw', db.sessions, db.exercises, async () => {
    await db.sessions.filter(s => s.sets.some(x => x.exerciseId === e.id && x.timed == null)).modify(s => {
      for (const set of s.sets) if (set.exerciseId === e.id && set.timed == null) set.timed = !!e.timed
    })
    await db.exercises.update(e.id, { timed })
  })
}

export function setError(weight: number, reps: number, timed: boolean, rir?: number) {
  if (!timed && (!Number.isFinite(weight) || weight < 0)) return '重量不可小於 0 kg。'
  if (!Number.isInteger(reps) || reps <= 0) return (timed ? '秒數' : '次數') + '請填大於 0 的整數。'
  if (!timed && rir != null && (!Number.isInteger(rir) || rir < 0 || rir > 10)) return 'RIR 請填 0 到 10 的整數。'
  return ''
}

/** 同一動作只有一批實際組數。舊課表若重複列出，先合計目標再對照完成數。 */
export function combinePlan(plan: PlanItem[]) {
  const grouped = new Map<number, PlanItem>()
  for (const item of plan) {
    const existing = grouped.get(item.exerciseId)
    if (existing) {
      existing.sets += item.sets
      if (item.light) existing.light = true
    } else grouped.set(item.exerciseId, { ...item })
  }
  return [...grouped.values()]
}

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
    return ex ? [{ exerciseId: ex.id, sets, reps: repTarget(ex, reps) }] : []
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
export function previousRecord(sessions: WorkoutSession[], current: Pick<WorkoutSession, 'id' | 'date'>, exercise: Exercise) {
  const matches = (x: WorkoutSet) => x.exerciseId === exercise.id && sameUnit(x, exercise)
  const prev = sessions.find((s) => s.id !== current.id && s.date <= current.date && s.sets.some(matches))
  return prev ? { date: prev.date, sets: prev.sets.filter(matches) } : null
}

/**
 * 雙重漸進法：每組都做到次數上限才加重，否則維持重量先把次數做滿。
 * 次數範圍不是純次數（例如「30 秒」）時不給建議。
 */
export function progressionHint(prevSets: WorkoutSet[], reps: string, light = false, repeated = false): string {
  if (!prevSets.length || /秒|分/.test(reps)) return ''
  if (light) return '今天減量，重量維持上次即可。'
  if (repeated) return '近期已練過，先依今天的狀態調整。'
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

/**
 * 一次訓練中某個動作的組數摘要。連續相同的組合併：
 * 全部相同寫成「40 kg × 12 次 × 3 組」；有變化時逐段列出，例如「12 kg × 8、12 kg × 10 × 2 組」。
 */
export function setsText(sets: WorkoutSet[], legacyTimed = false): string {
  const runs: { weight: number; reps: number; timed: boolean; n: number }[] = []
  for (const s of sets) {
    const last = runs[runs.length - 1]
    const timed = s.timed ?? legacyTimed
    if (last && last.timed === timed && last.weight === s.weight && last.reps === s.reps) last.n += 1
    else runs.push({ weight: s.weight, reps: s.reps, timed, n: 1 })
  }
  return runs.map(r => {
    const value = r.timed ? `${r.reps} 秒` : `${r.weight} kg × ${r.reps}${runs.length === 1 ? ' 次' : ''}`
    return runs.length === 1 || r.n > 1 ? `${value} × ${r.n} 組` : value
  }).join('、')
}

/** 單一組的文字：計時動作是「20 秒」，其餘是「40 kg × 12」 */
export const oneSet = (s: WorkoutSet, legacyTimed = false) => ((s.timed ?? legacyTimed) ? `${s.reps} 秒` : `${s.weight} kg × ${s.reps}`)

/** 把一串組數依動作分組，保留第一次出現的順序 */
export function setsByExercise(sets: WorkoutSet[]): [exerciseId: number, sets: WorkoutSet[]][] {
  const out = new Map<number, WorkoutSet[]>()
  for (const s of sets) out.set(s.exerciseId, [...(out.get(s.exerciseId) ?? []), s])
  return [...out]
}

/** Epley 公式估計的最大肌力，只用來比較同一個動作前後的表現 */
export const e1rm = (weight: number, reps: number) => weight * (1 + Math.min(reps, 12) / 30)

/** 課表完成了幾組；超過課表的組數不算進分子，沒有課表就以實際組數為準 */
export function sessionProgress(s: WorkoutSession): { done: number; total: number } {
  if (!s.plan?.length) return { done: s.sets.length, total: s.sets.length }
  let done = 0, total = 0
  for (const p of combinePlan(s.plan)) {
    done += Math.min(p.sets, s.sets.filter((x) => x.exerciseId === p.exerciseId).length)
    total += p.sets
  }
  return { done, total }
}

/**
 * 一次訓練的狀態。一組都沒做是還沒開始；課表做完、或使用者按了完成就是完成。
 * 只有今天的才可能是進行中：過去沒做完的不再提醒續練。
 */
export function sessionStatus(s: WorkoutSession, today: string): 'none' | 'active' | 'done' {
  if (!s.sets.length) return 'none'
  const { done, total } = sessionProgress(s)
  return s.finished || done >= total || s.date !== today ? 'done' : 'active'
}

export interface TodayWorkout {
  status: 'none' | 'active' | 'done'
  /** 進行中或最後完成的那一筆 */
  session?: WorkoutSession
  done: number
  total: number
  /** 今天實際做的組數與動作數 */
  sets: number
  exercises: number
}

/** 今天的訓練狀態；首頁的小芽與訓練頁共用 */
export function todayWorkout(sessions: WorkoutSession[], today: string): TodayWorkout {
  const list = sessions.filter((s) => s.date === today && s.sets.length > 0)
  const session = list.find((s) => sessionStatus(s, today) === 'active') ?? list[0]
  const all = list.flatMap((s) => s.sets)
  return {
    status: session ? sessionStatus(session, today) : 'none', session,
    ...(session ? sessionProgress(session) : { done: 0, total: 0 }),
    sets: all.length, exercises: new Set(all.map((x) => x.exerciseId)).size,
  }
}

/**
 * 取得某一天要記錄的那筆訓練：那天已經有紀錄就接著用（一天一筆），沒有才新建。
 * 接續時把新的課表接在原本的後面；原本沒有課表但已有紀錄的，先由已完成的組數還原課表。
 * 原本那次已經完成時是追加訓練：做過的動作再加上新課表的組數，當時沒做完的部分不帶過來。
 */
export async function sessionFor(date: string, plan: PlanItem[] = [], title?: string, keepPlan = false): Promise<number> {
  plan = combinePlan(plan)
  const existing = (await db.sessions.where('date').equals(date).toArray()).sort((a, b) => a.id - b.id)[0]
  // 補登用：只要找到那天的紀錄，不動它的課表
  if (existing && keepPlan) return existing.id
  if (!existing) {
    return db.sessions.add({ date, sets: [], ...(plan.length ? { plan } : {}), ...(title ? { title } : {}) })
  }
  const wasDone = sessionStatus(existing, date) === 'done'
  const doneSets = (id: number) => existing.sets.filter((x) => x.exerciseId === id).length
  let merged = withDone(existing.plan ?? [], existing)
  if (wasDone && plan.length) merged = merged.map((p) => ({ ...p, sets: doneSets(p.exerciseId) })).filter((p) => p.sets > 0)
  for (const p of plan) {
    const i = merged.findIndex((x) => x.exerciseId === p.exerciseId)
    if (i < 0) merged.push(p)
    else merged[i] = { ...p, sets: wasDone ? merged[i].sets + p.sets : Math.max(merged[i].sets, p.sets) }
  }
  await db.sessions.update(existing.id, {
    ...(plan.length ? { finished: undefined } : {}),
    ...(merged.length ? { plan: merged } : {}),
    ...(!existing.title && title && !existing.sets.length ? { title } : {}),
  })
  return existing.id
}

/** 課表補上已經做過、但不在課表裡的動作，訓練模式才看得到全部 */
function withDone(plan: PlanItem[], s: Pick<WorkoutSession, 'sets' | 'plan'>): PlanItem[] {
  const out = combinePlan(plan)
  for (const p of planFromSession(s as WorkoutSession)) if (!out.some((x) => x.exerciseId === p.exerciseId)) out.push(p)
  return out
}

/** 同一天存了多筆紀錄的日期數 */
export function duplicateDays(sessions: WorkoutSession[]): number {
  const count = new Map<string, number>()
  for (const s of sessions) count.set(s.date, (count.get(s.date) ?? 0) + 1)
  return [...count.values()].filter((n) => n > 1).length
}

/**
 * 把同一天的多筆訓練紀錄合併成一筆：組數依建立順序接在一起，課表與備註一併保留。
 * 回傳合併了幾天、少了幾筆紀錄。
 */
export async function mergeSameDaySessions(): Promise<{ days: number; removed: number }> {
  return db.transaction('rw', db.sessions, async () => {
    const byDate = new Map<string, WorkoutSession[]>()
    for (const s of (await db.sessions.toArray()).sort((a, b) => a.id - b.id)) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s])
    let days = 0, removed = 0
    for (const list of byDate.values()) {
      if (list.length < 2) continue
      const [keep, ...rest] = list
      const plan = combinePlan(list.flatMap((s) => s.plan ?? []))
      const notes = [...new Set(list.map((s) => s.note?.trim()).filter(Boolean))].join('\n')
      const title = list.find((s) => s.title && s.sets.length)?.title ?? keep.title
      const sets = list.flatMap((s) => s.sets)
      // 有任何一筆帶課表時才保留課表，並補上其他筆做過的動作
      const fullPlan = plan.length ? withDone(plan, { sets }) : []
      await db.sessions.put({
        ...keep,
        sets,
        ...(fullPlan.length ? { plan: fullPlan } : {}),
        ...(notes ? { note: notes } : {}),
        ...(title ? { title } : {}),
      })
      await db.sessions.bulkDelete(rest.map((s) => s.id))
      days += 1
      removed += rest.length
    }
    return { days, removed }
  })
}
