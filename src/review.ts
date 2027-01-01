import { isCardio } from './cardio'
import type { BodyLog, CardioLog, DayMark, Exercise, GoalRecord, MealLog, Settings, WorkoutSession } from './db'
import { goalsOn, workoutGoalsOn } from './goals'
import { addDays, daysBetween, intakeByDay, isPositiveFinite, KCAL_PER_KG, recentWeight } from './nutrition'
import { strengthTrend, waistTrend, type StrengthTrend, type WaistTrend } from './trends'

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
/** 至少要計入幾天飲食紀錄才評論攝取 */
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
/** 體態重組看腰圍的天數：變化慢，比體重多看一週，也和能量校正的視窗一致 */
const RECOMP_WAIST_DAYS = 28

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
  // 體態重組：看腰圍和肌力，不看體重有沒有下降
  | 'recomp-improving' // 體態改善：腰圍下降，肌力維持或進步
  | 'recomp-training' // 訓練進步：腰圍穩定，肌力進步
  | 'recomp-watch' // 持續觀察：變化不明顯或資料不足
  | 'recomp-check' // 需要檢視：肌力下滑，或腰圍和體重一起上升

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
  strength: StrengthTrend
  /** 趨勢期間內腰圍的變化（最後一筆 − 第一筆）；紀錄不足時為 null */
  waist: WaistTrend | null
  verdict: Verdict
  /** 一句結論 */
  headline: string
  /** 補充說明與建議的下一步 */
  detail: string
  /** 建議前往的頁面 */
  goTo?: 'diet' | 'training' | 'body' | 'waist'
}

/** 線性迴歸斜率（每天變化量） */
function slope(points: { x: number; y: number }[]): number {
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length
  const my = points.reduce((s, p) => s + p.y, 0) / points.length
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  return sxx === 0 ? 0 : points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx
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
  const recomp = settings.phase === 'recomp'

  // ── 飲食：到昨天為止的 7 天，逐日對照當時的目標 ──
  const { byDay, partialDays } = intakeByDay(input.mealLogs, input.marks, today, from, to)
  const completeDays = byDay.size
  let intakeSum = 0, goalSum = 0
  for (const [date, kcal] of byDay) {
    intakeSum += kcal
    goalSum += goalsOn(date, history, settings).kcalGoal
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
  const expectedPerWeek = !maintain && !recomp && deficit > 0 ? -(deficit * 7) / KCAL_PER_KG : maintain ? 0 : null

  // ── 腰圍：減脂和體重看同一段期間；重組看 28 天 ──
  const recompFrom = addDays(today, -(RECOMP_WAIST_DAYS - 1))
  const waist = waistTrend(input.bodyLogs, recomp ? recompFrom : trendFrom, today)

  // ── 肌力表現 ──
  const strength = strengthTrend(sessions, input.exercises, today)
  const { dropped } = strength

  // ── 結論 ──
  const weight = avg7
  const strengthNote =
    dropped.length >= 2 && !maintain && !recomp && deficit > 0
      ? `另外，${dropped.slice(0, 2).map((d) => d.name).join('、')}等 ${dropped.length} 個動作的表現比前幾週下滑，可能是赤字偏大或恢復不足，留意睡眠與蛋白質。`
      : ''
  let verdict: Verdict
  let headline: string
  let detail: string
  let goTo: Review['goTo']

  const reached = !maintain && !recomp && settings.targetWeight != null && settings.planStartWeight != null
    && settings.planStartWeight > settings.targetWeight && avg7 != null && avg7 <= settings.targetWeight

  if (reached) {
    verdict = 'reached'
    headline = `7 日平均體重 ${avg7!.toFixed(1)} kg，已經到達目標 ${settings.targetWeight!.toFixed(1)} kg。`
    detail = '繼續維持赤字不是必要的。可以轉為維持階段，把熱量調回每日消耗。'
  } else if (recomp) {
    // 重組不以體重下降為目標，體重或飲食紀錄不足也能先看腰圍和肌力；只有減太快仍優先提醒
    const gaining = perWeek != null && avg7 != null && perWeek > avg7 * STABLE
    const waistText = waist && `腰圍 ${waist.from.toFixed(1)} → ${waist.to.toFixed(1)} cm`
    if (perWeek != null && avg7 != null && perWeek < -avg7 * TOO_FAST) {
      verdict = 'too-fast'
      headline = `體重每週下降 ${Math.abs(perWeek).toFixed(2)} kg，超過體重的 1%，速度偏快。`
      detail = '體態重組不需要快速減重，減太快比較容易流失肌肉。先確認有沒有吃到每日熱量目標。'
      goTo = 'diet'
    } else if (strength.state === 'down' || (waist?.state === 'up' && (gaining || strength.state === 'flat'))) {
      verdict = 'recomp-check'
      headline = strength.state === 'down' ? '需要檢視：主要動作的表現比前幾週下滑。' : '需要檢視：腰圍在上升。'
      detail = strength.state === 'down'
        ? `${dropped.length ? `${dropped.slice(0, 2).map((d) => d.name).join('、')}等動作退步較多。` : ''}先看睡眠、恢復和有沒有吃夠，再考慮減少訓練量。${waist?.state === 'up' ? '腰圍也在上升，' : ''}不急著改熱量。`
        : `${waistText}${gaining ? `，體重每週 +${perWeek!.toFixed(2)} kg` : '，肌力沒有明顯進步'}。先核對飲食份量和訓練執行，再到能量分析看推算值。`
      goTo = strength.state === 'down' ? 'training' : 'body'
    } else if (waist?.state === 'down' && strength.state) {
      verdict = 'recomp-improving'
      headline = `體態改善：${waistText}，肌力${strength.state === 'up' ? '也在進步' : '維持住了'}。`
      detail = '照目前的計畫繼續，體重持平或微幅上升都不需要減熱量。'
    } else if (waist?.state === 'flat' && strength.state === 'up') {
      verdict = 'recomp-training'
      headline = '訓練進步：腰圍穩定，肌力在上升。'
      detail = '訓練有效，維持目前的計畫。剛開始訓練時肌力進步不一定代表長肌肉，繼續看腰圍的走向。'
    } else {
      verdict = 'recomp-watch'
      const missing = [!waist && '腰圍（至少兩筆、相隔 10 天）', !strength.state && '肌力（至少兩個動作隔兩週各做過一次）'].filter(Boolean).join('和')
      headline = missing ? '持續觀察：還在累積資料。' : '持續觀察：目前變化還不明顯。'
      detail = missing
        ? `還缺${missing}的紀錄。每週固定時間量一次腰圍，就能看出走向。${waist?.state === 'down' ? '目前腰圍在下降，是好的方向。' : ''}`
        : '體態重組的變化比較慢，先照計畫走，隔幾週再看。'
      if (!waist) goTo = 'waist'
    }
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
  } else if (!completeDays && !partialDays && !ws.length && !strengthDays) {
    verdict = 'no-data'
    headline = '這週還沒有足夠的紀錄可以回顧。'
    detail = '先記下每天的飲食和幾次體重，下週這裡就會有內容。'
    goTo = 'diet'
  } else if (completeDays < MIN_DIET_DAYS) {
    verdict = 'need-diet'
    headline = `過去 7 天只計入 ${completeDays} 天的飲食紀錄，還不足以判斷計畫是否合適。`
    detail = partialDays
      ? `另有 ${partialDays} 天曾標為沒記完，未計入平均。`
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
    headline = `進度比預期慢，平均攝取比目標少 ${Math.round(-diff)} kcal。`
    detail = `過去 7 天計入 ${completeDays} 天的飲食紀錄。請先核對這些日期的餐點與份量，僅憑目前紀錄還無法判斷原因。`
    goTo = 'body'
  } else if (waist?.state === 'down' && !dropped.length && perWeek <= weight * STABLE) {
    // 體重沒照預期降，但腰圍在縮小、肌力沒退步、體重也沒有明顯上升：有在重訓時常見，不該當成落後
    verdict = 'recomp'
    headline = `體重每週 ${perWeek > 0.004 ? '+' : ''}${perWeek.toFixed(2)} kg，比預期的 ${expectedPerWeek.toFixed(2)} kg 慢，但腰圍從 ${waist.from.toFixed(1)} 降到 ${waist.to.toFixed(1)} cm。`
    detail = `${strength.compared ? '肌力表現也沒有退步，' : ''}比較像是脂肪在減少、同時保住肌肉，體重才沒有跟著掉。先照目前的計畫繼續，不需要減熱量。${diff != null && diff > NEAR_KCAL ? `這週平均攝取比目標多 ${Math.round(diff)} kcal，拉回目標會更穩。` : ''}`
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
    strength,
    waist,
    verdict, headline, detail, goTo,
  }
}
