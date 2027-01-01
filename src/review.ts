import { isCardio } from './cardio'
import type { BodyLog, CardioLog, DayMark, Exercise, GoalRecord, MealLog, Settings, WorkoutSession } from './db'
import { goalsOn, workoutGoalsOn } from './goals'
import { addDays, daysBetween, isPositiveFinite, KCAL_PER_KG, recentWeight } from './nutrition'
import { e1rm } from './workout'

/**
 * 每週回顧：把過去一週的執行情況和體重趨勢放在一起，給一個結論。
 *
 * 原則：
 * - 先看資料夠不夠，再談計畫對不對。紀錄不完整時不評論進度。
 * - 進度不如預期時，先看是不是吃得比目標多，再懷疑每日消耗估錯；不會直接叫人少吃。
 * - 「照目前的計畫繼續」也是一種結論。
 * - 只給建議，不改任何數字。
 *
 * 判斷用的門檻（幾天、幾個百分比）是保守的經驗值，不是臨床標準。
 */

/** 回顧飲食用的天數：到昨天為止的 7 天（今天還沒吃完，不算） */
const DIET_DAYS = 7
/** 飲食至少要有幾天完整紀錄才評論攝取 */
const MIN_DIET_DAYS = 4
/** 體重趨勢看最近幾天；至少要幾筆、橫跨幾天 */
const TREND_DAYS = 21
const MIN_WEIGHS = 4
const MIN_SPAN = 10
/** 每週減重超過體重的這個比例視為太快 */
const TOO_FAST = 0.01
/** 實際速度不到預期的這個比例視為明顯落後 */
const SLOW_RATIO = 0.5
/** 維持階段：每週變化在體重的這個比例內視為穩定 */
const STABLE = 0.0035
/** 平均攝取和目標差多少 kcal 以內算「接近目標」 */
const NEAR_KCAL = 100
/** 主要動作的估計最大肌力掉多少算下滑 */
const STRENGTH_DROP = 0.05
/** 腰圍：趨勢期間內至少兩筆、相隔這麼多天，縮小達這個公分數才算「在下降」（量測誤差約 0.5 cm） */
const WAIST_SPAN = 10
const WAIST_DROP = 0.5

export type Verdict =
  | 'no-data' // 幾乎沒有紀錄
  | 'need-diet' // 飲食紀錄不足
  | 'need-weight' // 體重紀錄不足
  | 'reached' // 已達目標體重
  | 'too-fast' // 減得太快
  | 'on-track' // 符合預期
  | 'recomp' // 體重沒照預期降，但腰圍在縮小、肌力沒退步
  | 'slow-intake' // 落後，攝取高於目標
  | 'below-target' // 落後，已記錄攝取明顯低於目標
  | 'slow-tdee' // 落後，但攝取接近目標
  | 'stable' // 維持階段：穩定
  | 'drifting' // 維持階段：體重在漂移

export interface Review {
  from: string
  to: string
  diet: { completeDays: number; partialDays: number; avgIntake: number | null; goal: number; diff: number | null }
  /** 和飲食同一段期間（到昨天為止的 7 天），目標用期間最後一天生效的安排 */
  training: { strengthDays: number; strengthGoal: number; cardioMinutes: number; cardioGoal: number | null }
  /** 期間內最後一次調整計畫的日期；沒有調整過是 null */
  planChanged: string | null
  /** 今天才調整計畫：這次回顧仍以調整前的為準 */
  changedToday: boolean
  weight: { perWeek: number | null; expectedPerWeek: number | null; avg7: number | null; weighs: number; count7: number; latest?: BodyLog }
  strength: { compared: number; dropped: { name: string; pct: number }[] }
  /** 趨勢期間內腰圍的變化（最後一筆 − 第一筆）；紀錄不足時為 null */
  waist: { change: number; from: number; to: number } | null
  verdict: Verdict
  /** 一句結論 */
  headline: string
  /** 補充說明與建議的下一步 */
  detail: string
  /** 建議前往的頁面 */
  goTo?: 'diet' | 'training' | 'body'
  maintain: boolean
}

/** 線性迴歸斜率（每天變化量） */
function slope(points: { x: number; y: number }[]): number {
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length
  const my = points.reduce((s, p) => s + p.y, 0) / points.length
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  return sxx === 0 ? 0 : points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx
}


/** 各動作在某段期間內的最佳表現 */
function bestByExercise(sessions: WorkoutSession[], from: string, to: string): Map<number, number> {
  const out = new Map<number, number>()
  for (const s of sessions) {
    if (s.date < from || s.date > to) continue
    for (const set of s.sets) {
      if (!(set.weight > 0) || !(set.reps > 0)) continue
      const v = e1rm(set.weight, set.reps)
      if (v > (out.get(set.exerciseId) ?? 0)) out.set(set.exerciseId, v)
    }
  }
  return out
}

export function weeklyReview(input: {
  today: string
  settings: Settings
  history: GoalRecord[]
  bodyLogs: BodyLog[]
  mealLogs: MealLog[]
  marks: DayMark[]
  sessions: WorkoutSession[]
  cardio: CardioLog[]
  exercises: Exercise[]
}): Review {
  const { today, settings, history, sessions } = input
  const to = addDays(today, -1)
  const from = addDays(to, -(DIET_DAYS - 1))
  const maintain = settings.phase === 'maintain'

  // ── 飲食：到昨天為止的 7 天，只算使用者確認已記完的日子 ──
  const done = new Map(input.marks.map((m) => [m.date, m.dietDone]))
  const byDay = new Map<string, number>()
  for (const m of input.mealLogs) {
    if (m.date >= from && m.date <= to) byDay.set(m.date, (byDay.get(m.date) ?? 0) + m.kcal)
  }
  let completeDays = 0, partialDays = 0, intakeSum = 0, goalSum = 0
  for (const [date, kcal] of byDay) {
    const goal = goalsOn(date, history, settings).kcalGoal
    if (done.get(date) === true) {
      completeDays += 1
      intakeSum += kcal
      goalSum += goal
    } else {
      partialDays += 1
    }
  }
  const avgIntake = completeDays ? intakeSum / completeDays : null
  const goal = completeDays ? goalSum / completeDays : goalsOn(to, history, settings).kcalGoal
  const diff = avgIntake != null ? avgIntake - goal : null

  // ── 訓練：和飲食同一段期間，今天還沒過完不算 ──
  const strengthDays = new Set(sessions.filter((s) => s.date >= from && s.date <= to && s.sets.length > 0).map((s) => s.date)).size
  const cardioMinutes = input.cardio
    .filter((l) => l.date >= from && l.date <= to && isCardio(l.activity))
    .reduce((s, l) => s + l.minutes, 0)
  const workoutGoals = workoutGoalsOn(to, history, settings)
  const changes = history.filter((h) => h.source !== 'baseline' && h.date >= from && h.date <= today).map((h) => h.date).sort()
  const planChanged = changes.filter((d) => d <= to).pop() ?? null

  // ── 體重趨勢 ──
  const wFrom = addDays(today, -(TREND_DAYS - 1))
  // 新階段只比較切換後的量測。回顧的飲食、運動仍逐日對照當時的計畫。
  const trendFrom = settings.planStartDate && settings.planStartDate > wFrom && settings.planStartDate <= today ? settings.planStartDate : wFrom
  const ws = input.bodyLogs.filter((l) => l.weight != null && isPositiveFinite(l.weight) && l.date >= trendFrom && l.date <= today).sort((a, b) => a.date.localeCompare(b.date))
  const enoughWeight = ws.length >= MIN_WEIGHS && daysBetween(ws[0].date, ws[ws.length - 1].date) >= MIN_SPAN
  const perWeek = enoughWeight ? slope(ws.map((l) => ({ x: daysBetween(wFrom, l.date), y: l.weight! }))) * 7 : null
  const { latest, count: count7, average } = recentWeight(input.bodyLogs, today, settings.planStartDate)
  const avg7 = average ?? null
  // 預期速度用每一天當時的計畫平均，今天改目標才不會回頭改寫過去三週的評價；新階段只從起始日算起
  let deficitSum = 0
  for (let d = trendFrom; d <= today; d = addDays(d, 1)) {
    const g = goalsOn(d, history, settings)
    deficitSum += g.tdee - g.kcalGoal
  }
  const deficit = deficitSum / (daysBetween(trendFrom, today) + 1)
  const expectedPerWeek = !maintain && deficit > 0 ? -(deficit * 7) / KCAL_PER_KG : maintain ? 0 : null

  // ── 腰圍：和體重看同一段期間，比較第一筆和最後一筆 ──
  const waists = input.bodyLogs.filter((l) => l.waist != null && l.date >= trendFrom && l.date <= today).sort((a, b) => a.date.localeCompare(b.date))
  const waist =
    waists.length >= 2 && daysBetween(waists[0].date, waists[waists.length - 1].date) >= WAIST_SPAN
      ? { change: waists[waists.length - 1].waist! - waists[0].waist!, from: waists[0].waist!, to: waists[waists.length - 1].waist! }
      : null

  // ── 肌力表現：最近 14 天和之前 28 天都做過的動作，比較最佳表現 ──
  const recent = bestByExercise(sessions, addDays(today, -13), today)
  const earlier = bestByExercise(sessions, addDays(today, -41), addDays(today, -14))
  const names = new Map(input.exercises.map((e) => [e.id, e.name]))
  const dropped: { name: string; pct: number }[] = []
  let compared = 0
  for (const [id, now] of recent) {
    const before = earlier.get(id)
    if (!before) continue
    compared += 1
    const change = now / before - 1
    if (change <= -STRENGTH_DROP) dropped.push({ name: names.get(id) ?? '動作', pct: Math.round(-change * 100) })
  }
  dropped.sort((a, b) => b.pct - a.pct)

  // ── 結論 ──
  const weight = avg7
  const strengthNote =
    dropped.length >= 2 && !maintain && deficit > 0
      ? `另外，${dropped.slice(0, 2).map((d) => d.name).join('、')}等 ${dropped.length} 個動作的表現比前幾週下滑，可能是赤字偏大或恢復不足，留意睡眠與蛋白質。`
      : ''
  let verdict: Verdict
  let headline: string
  let detail: string
  let goTo: Review['goTo']

  const reached = !maintain && settings.targetWeight != null && settings.planStartWeight != null
    && settings.planStartWeight > settings.targetWeight && avg7 != null && avg7 <= settings.targetWeight

  if (reached) {
    verdict = 'reached'
    headline = `7 日平均體重 ${avg7!.toFixed(1)} kg，已經到達目標 ${settings.targetWeight!.toFixed(1)} kg。`
    detail = '繼續維持赤字不是必要的。可以轉為維持階段，把熱量調回每日消耗。'
  } else if (avg7 == null && (latest || settings.planStartDate)) {
    verdict = 'need-weight'
    headline = '本階段近 7 天沒有體重紀錄。'
    detail = '補上近期量測，才能判斷目前的進度。'
    goTo = 'body'
  } else if (settings.planStartDate && settings.planStartDate > wFrom && perWeek == null) {
    verdict = 'need-weight'
    headline = `${maintain ? '維持' : '減脂'}階段的體重紀錄累積中。`
    detail = `從 ${settings.planStartDate} 開始，至少需要 ${MIN_WEIGHS} 筆體重，第一筆和最後一筆須相隔 ${MIN_SPAN} 天以上。`
    goTo = 'body'
  } else if (!byDay.size && !ws.length && !strengthDays) {
    verdict = 'no-data'
    headline = '這週還沒有足夠的紀錄可以回顧。'
    detail = '先記下每天的飲食和幾次體重，下週這裡就會有內容。'
    goTo = 'diet'
  } else if (completeDays < MIN_DIET_DAYS) {
    verdict = 'need-diet'
    headline = `過去 7 天只有 ${completeDays} 天的飲食確認記完，還不足以判斷計畫是否合適。`
    detail = partialDays
      ? `另有 ${partialDays} 天有紀錄，但還沒確認或沒記完，所以沒有計入。把紀錄補齊並確認記完，再來看進度。`
      : '先維持目前的計畫，把這週的飲食記完整，再來看進度。'
    goTo = 'diet'
  } else if (perWeek == null || weight == null) {
    verdict = 'need-weight'
    headline = '體重紀錄還不夠看出趨勢。'
    detail = `最近 ${TREND_DAYS} 天需要至少 ${MIN_WEIGHS} 筆、相隔 ${MIN_SPAN} 天以上。每週量 2–3 次，固定在早上起床後量比較穩定。`
    goTo = 'body'
  } else if (maintain) {
    if (Math.abs(perWeek) <= weight * STABLE) {
      verdict = 'stable'
      headline = `體重穩定（每週 ${perWeek > 0.004 ? '+' : ''}${perWeek.toFixed(2)} kg），維持階段運作正常。`
      detail = '照目前的熱量繼續即可，不需要調整。'
    } else {
      verdict = 'drifting'
      headline = `維持階段體重仍在${perWeek < 0 ? '下降' : '上升'}（每週 ${perWeek > 0.004 ? '+' : ''}${perWeek.toFixed(2)} kg）。`
      detail = '每日消耗的估算可能和實際有落差。到體態頁看「依紀錄推算」的數值，資料足夠時可以預覽調整。'
      goTo = 'body'
    }
  } else if (perWeek < -weight * TOO_FAST) {
    verdict = 'too-fast'
    headline = `體重每週下降 ${Math.abs(perWeek).toFixed(2)} kg，超過體重的 1%，速度偏快。`
    detail = `減太快比較容易流失肌肉，也難長期維持。${diff != null && diff < -NEAR_KCAL ? `這週平均攝取比目標少 ${Math.round(-diff)} kcal，先吃回目標。` : '到體態頁看依紀錄推算的每日消耗，可能需要把熱量目標調高。'}`
    goTo = diff != null && diff < -NEAR_KCAL ? 'diet' : 'body'
  } else if (expectedPerWeek == null || expectedPerWeek === 0) {
    verdict = 'on-track'
    headline = `體重每週 ${perWeek > 0.004 ? '+' : ''}${perWeek.toFixed(2)} kg；目前的熱量目標沒有設定赤字。`
    detail = '如果想減脂，到設定頁規劃目標；如果是想維持，照目前的方式繼續即可。'
  } else if (perWeek <= expectedPerWeek * SLOW_RATIO) {
    verdict = 'on-track'
    headline = `體重每週 ${perWeek.toFixed(2)} kg，計畫預期約 ${expectedPerWeek.toFixed(2)} kg，方向和速度都符合。`
    detail = '照目前的計畫繼續，不需要調整。'
  } else if (diff != null && diff < -NEAR_KCAL) {
    verdict = 'below-target'
    headline = `進度比預期慢，已確認的平均攝取比目標少 ${Math.round(-diff)} kcal。`
    detail = `過去 7 天有 ${completeDays} 天確認記完。請先核對這些日期的餐點與份量，僅憑目前紀錄還無法判斷原因。`
    goTo = 'body'
  } else if (waist && waist.change <= -WAIST_DROP && !dropped.length && perWeek <= weight * STABLE) {
    // 體重沒照預期降，但腰圍在縮小、肌力沒退步、體重也沒有明顯上升：有在重訓時常見，不該當成落後
    verdict = 'recomp'
    headline = `體重每週 ${perWeek > 0.004 ? '+' : ''}${perWeek.toFixed(2)} kg，比預期的 ${expectedPerWeek.toFixed(2)} kg 慢，但腰圍從 ${waist.from.toFixed(1)} 降到 ${waist.to.toFixed(1)} cm。`
    detail = `${compared ? '肌力表現也沒有退步，' : ''}比較像是脂肪在減少、同時保住肌肉，體重才沒有跟著掉。先照目前的計畫繼續，不需要減熱量。${diff != null && diff > NEAR_KCAL ? `這週平均攝取比目標多 ${Math.round(diff)} kcal，拉回目標會更穩。` : ''}`
  } else if (diff != null && diff > NEAR_KCAL) {
    verdict = 'slow-intake'
    headline = `進度比預期慢：體重每週 ${perWeek > 0.004 ? '+' : ''}${perWeek.toFixed(2)} kg，預期約 ${expectedPerWeek.toFixed(2)} kg。`
    detail = `這週平均攝取 ${Math.round(avgIntake!)} kcal，比目標多 ${Math.round(diff)} kcal。先把攝取拉回目標，不需要改計畫。`
    goTo = 'diet'
  } else {
    verdict = 'slow-tdee'
    headline = `進度比預期慢：體重每週 ${perWeek > 0.004 ? '+' : ''}${perWeek.toFixed(2)} kg，預期約 ${expectedPerWeek.toFixed(2)} kg，但攝取已經接近目標。`
    detail = '先不要急著少吃。比較可能是每日消耗被高估，或有沒記到的東西（飲料、醬料、零食）。到體態頁看依紀錄推算的數值；一兩週的停滯也可能只是水分。'
    goTo = 'body'
  }
  if (strengthNote && verdict !== 'no-data' && verdict !== 'reached' && verdict !== 'below-target' && verdict !== 'need-weight') detail += strengthNote

  return {
    from, to,
    diet: { completeDays, partialDays, avgIntake, goal, diff },
    training: { strengthDays, strengthGoal: workoutGoals.strength, cardioMinutes, cardioGoal: workoutGoals.cardio },
    planChanged, changedToday: changes.includes(today),
    weight: { perWeek, expectedPerWeek, avg7, weighs: ws.length, count7, latest },
    strength: { compared, dropped },
    waist,
    verdict, headline, detail, goTo, maintain,
  }
}
