import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Bar, Stat } from '../components'
import {
  CAL_CLOSE, CAL_FAR, CAL_INTERVAL, CAL_MIN, CAL_STEP, CAL_WINDOW, calibrateTdee, flagDays, holdLowering, nextTdee, type FlaggedDay,
} from '../calibration'
import { db, type BodyLog, type Settings } from '../db'
import { addGoalRecord, goalsOn, goalSource, tdeeSourceLabel } from '../goals'
import { writeDayMark } from '../meals'
import { addDays, daysBetween, formatDate, isPositiveFinite, KCAL_PER_KG, planBasis, r0 } from '../nutrition'
import { buildPlan } from '../plan'
import { strengthTrend, waistTrend } from '../trends'
import './energy.css'

const signed = (n: number, digits = 1) => `${n > 0 ? '+' : ''}${n.toFixed(digits)}`
const REASON: Record<FlaggedDay['reason'], string> = {
  breakfast: '只有固定早餐', low: '比平常少很多', high: '比平常多很多，可能重複記錄',
}

/** 把過去某幾天標為確實吃這樣（true）或不納入統計（false）。只標仍有飲食紀錄的日子。 */
function markDays(days: [date: string, counted: boolean][]) {
  return db.transaction('rw', db.dayMarks, db.mealLogs, async () => {
    for (const [date, dietDone] of days) {
      if (!await db.mealLogs.where('date').equals(date).count()) continue
      await writeDayMark({ ...await db.dayMarks.get(date), date, dietDone })
    }
  })
}

/** 體態頁的「每日能量消耗」：依飲食與體重紀錄推算，確認後才調整計畫 */
export default function Energy({ today, logs, settings }: { today: string; logs: BodyLog[]; settings: Settings }) {
  // 全部讀到後才推算，避免先閃過一個不完整的數字
  const data = useLiveQuery(async () => {
    const from = addDays(today, -(CAL_WINDOW - 1))
    const [mealLogs, marks, sessions, exercises, history] = await Promise.all([
      db.mealLogs.where('date').between(from, today, true, true).toArray(),
      db.dayMarks.where('date').between(from, today, true, true).toArray(),
      db.sessions.where('date').between(addDays(today, -41), today, true, true).toArray(),
      db.exercises.toArray(),
      db.goalHistory.toArray(),
    ])
    return { mealLogs, marks, sessions, exercises, history }
  }, [today])
  const [previewing, setPreviewing] = useState(false)
  const [msg, setMsg] = useState('')

  if (!data) return null
  const { history } = data
  const hold = settings.phase === 'maintain' || settings.phase === 'recomp'
  const cal = calibrateTdee(logs, data.mealLogs, data.marks, today)
  const flagged = flagDays(data.mealLogs, data.marks, today, (date) => goalsOn(date, history, settings).kcalGoal)
  const logged = new Set(data.mealLogs.map((l) => l.date))
  const excluded = data.marks.filter((m) => m.dietDone === false && m.date < today && logged.has(m.date)).map((m) => m.date).sort().reverse()

  const lastCal = history.filter((h) => h.source === 'calibrated').map((h) => h.date).sort().pop()
  const sinceCal = lastCal ? daysBetween(lastCal, today) : CAL_INTERVAL
  const estimate = cal.tdee != null ? Math.round(cal.tdee / 10) * 10 : null
  const gap = estimate != null ? estimate - settings.tdee : 0
  const newTdee = estimate != null ? nextTdee(settings.tdee, estimate) : settings.tdee

  // 採用新的每日消耗後的熱量與營養素：目標和速度不變，只換每日消耗重算
  const { weight, bodyFat } = planBasis(logs, today)
  const age = settings.birthYear ? new Date().getFullYear() - settings.birthYear : undefined
  const plan =
    estimate != null && settings.sex && age && settings.heightCm && weight != null && (hold || settings.targetWeight)
      ? buildPlan({
          sex: settings.sex, age, heightCm: settings.heightCm, weight, bodyFat, tdee: newTdee,
          goalType: 'weight', pace: settings.pace ?? 'gentle', hold,
          // 維持與重組沒有要減的重量：目標就是目前的體重，熱量會等於每日消耗
          targetWeight: hold ? weight : settings.targetWeight,
        })
      : null
  // 還沒用「規劃目標」建立過計畫：維持同樣的赤字，差額由碳水吸收
  const fallbackKcal = Math.round((newTdee - (settings.tdee - settings.kcalGoal)) / 10) * 10
  const next = plan?.ok
    ? { kcal: plan.kcal, protein: plan.protein, carbs: plan.carbs, fat: plan.fat, notes: plan.notes }
    : {
        kcal: fallbackKcal, protein: settings.proteinGoal, fat: settings.fatGoal,
        carbs: Math.max(0, Math.round((fallbackKcal - settings.proteinGoal * 4 - settings.fatGoal * 9) / 4)),
        notes: ['還沒有用「規劃目標」建立計畫，這裡維持原本的每日赤字，蛋白質與脂肪不變，差額由碳水調整。'],
      }
  // 原值有效仍可能在扣掉既有赤字時歸零，不允許用備用公式繞過計畫檢查。
  const invalid = cal.invalidEnergy || (estimate != null && !((plan == null || plan.ok)
    && isPositiveFinite(next.kcal) && [next.protein, next.carbs, next.fat].every((n) => Number.isFinite(n) && n >= 0)))

  const usable = estimate != null && !invalid && !flagged.length
  const waiting = gap < 0
    ? holdLowering(settings, waistTrend(logs, addDays(today, -(CAL_WINDOW - 1)), today), strengthTrend(data.sessions, data.exercises, today), today)
    : null
  const canAdjust = usable && cal.ready && sinceCal >= CAL_INTERVAL && Math.abs(gap) > CAL_CLOSE && !waiting
  const range = usable ? `${r0(Math.round((cal.tdee! - cal.margin!) / 10) * 10)}–${r0(Math.round((cal.tdee! + cal.margin!) / 10) * 10)}` : ''

  const ready: [label: string, have: number, need: number, unit: string][] = [
    ['體重紀錄', cal.weighDays, CAL_MIN.weighDays, '天'],
    ['前 14 天的體重', cal.earlyWeighs, CAL_MIN.halfWeighs, '天'],
    ['後 14 天的體重', cal.lateWeighs, CAL_MIN.halfWeighs, '天'],
    ['體重紀錄的時間跨度', cal.spanDays, CAL_MIN.spanDays, '天'],
    ['計入的飲食天數', cal.loggedDays, CAL_MIN.loggedDays, '天'],
  ]
  const rows: [label: string, from: number, to: number, unit: string][] = [
    ['每日消耗', settings.tdee, newTdee, 'kcal'],
    ['每日熱量目標', settings.kcalGoal, next.kcal, 'kcal'],
    ['蛋白質', settings.proteinGoal, next.protein, 'g'],
    ['碳水', settings.carbGoal, next.carbs, 'g'],
    ['脂肪', settings.fatGoal, next.fat, 'g'],
  ]

  async function applyAdjust() {
    if (!canAdjust || !previewing) return
    const note = `近 ${CAL_WINDOW} 天計入 ${cal.loggedDays} 天飲食紀錄，平均攝取 ${r0(cal.avgIntake!)} kcal，體重每週 ${signed(cal.kgPerWeek!, 2)} kg，推算約 ${estimate} kcal`
    await db.transaction('rw', db.settings, db.goalHistory, async () => {
      await addGoalRecord({
        date: today, kcalGoal: next.kcal, proteinGoal: next.protein, carbGoal: next.carbs, fatGoal: next.fat, tdee: newTdee,
        startWeight: settings.planStartWeight ?? weight ?? 0, targetWeight: settings.targetWeight ?? 0,
        source: 'calibrated', kind: 'adjust', note,
      }, settings)
      // 微調：起始日與起始體重不動，里程碑的進度延續
      await db.settings.update('main', {
        tdee: newTdee, tdeeSource: 'calibrated', kcalGoal: next.kcal, proteinGoal: next.protein, carbGoal: next.carbs, fatGoal: next.fat,
        calDeferUntil: undefined,
      })
    })
    setPreviewing(false)
    setMsg(`已調整：每日消耗 ${newTdee} kcal、每日熱量目標 ${next.kcal} kcal，並記入目標歷史。`)
  }

  return (
    <section className="card body-energy">
      <h2>每日能量消耗</h2>
      {msg && <p key={msg} className="plan-applied" role="status">✓ {msg}</p>}
      <div className="grid3">
        <Stat label="目前採用" value={r0(settings.tdee)} unit="kcal" />
        <Stat label={cal.ready ? '依紀錄推算' : '推算參考值'} value={usable ? `約 ${estimate}` : '—'} unit={usable ? 'kcal' : undefined} />
        <Stat label="每日攝取目標" value={r0(settings.kcalGoal)} unit="kcal" />
      </div>
      <details className="plan-disclosure">
        <summary>查看數值來源與計算方式</summary>
        <p>目前採用的每日消耗來自{tdeeSourceLabel(settings)}，每日攝取目標來自{goalSource(settings, history).label}。兩者對應的計畫赤字為 {r0(Math.max(0, settings.tdee - settings.kcalGoal))} kcal。</p>
        <p>推算採用近 {CAL_WINDOW} 天的飲食紀錄與體重變化。有記錄的日子會自動計入，漏記會讓推算偏低，所以看起來不尋常的日子要先由你確認。</p>
        {usable && <p>平均每日攝取 {r0(cal.avgIntake!)} − 每日體重變化 {signed(cal.kgPerWeek! / 7, 3)} kg × {KCAL_PER_KG} kcal ≈ {r0(cal.tdee!)} kcal。短期體重變化有很大一部分是水分，這只是粗估，不能證明你吃得夠不夠。</p>}
        <p>每次只往推算值調整一半，最多 {CAL_STEP} kcal，並且相隔 {CAL_INTERVAL} 天以上。相鄰兩次推算有一半的資料重疊，結果相近不代表又驗證了一次。</p>
      </details>

      {flagged.length > 0 && <FlagReview days={flagged} />}

      <h3>資料準備程度（近 {CAL_WINDOW} 天）</h3>
      {ready.map(([label, have, need, unit]) => (
        <div className="macro" key={label}>
          <div className="row between">
            <span>{have >= need ? '✓ ' : ''}{label}</span>
            <span className="num muted">{have} / {need} {unit}</span>
          </div>
          <Bar value={have} max={need} />
        </div>
      ))}
      {cal.partialDays > 0 && (
        <p className="note">另有 {cal.partialDays} 天未計入，包括今天尚未記完或標為沒記完的日期。</p>
      )}
      {cal.missingDays >= 3 && cal.missingWeekend * 2 >= cal.missingDays && (
        <p className="note">沒計入的 {cal.missingDays} 天裡有 {cal.missingWeekend} 天是週末。週末通常吃得不一樣，少了這些天，平均攝取可能會偏離實際。</p>
      )}
      {excluded.length > 0 && (
        <details className="plan-disclosure">
          <summary>已排除 {excluded.length} 天</summary>
          <ul className="list">
            {excluded.map((date) => (
              <li key={date}>
                <span className="grow">{formatDate(date)}</span>
                <button className="btn small" aria-label={`${formatDate(date)}改為計入`} onClick={() => markDays([[date, true]])}>改為計入</button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {invalid ? (
        <p className="planner-error" role="alert">
          {cal.invalidEnergy ? '推算出的每日消耗不合理。' : plan?.error ?? '調整後的熱量或營養數值無效。'}已保留原計畫。請核對近 {CAL_WINDOW} 天的體重、飲食熱量及紀錄日期。
        </p>
      ) : flagged.length ? (
        <p className="muted" style={{ marginTop: 10 }}>確認完上面的日期後，才會顯示推算結果。</p>
      ) : !usable ? (
        <p className="muted" style={{ marginTop: 10 }}>資料還不夠，暫時維持目前採用的數值。沒記錄飲食的日子不會被當成 0 kcal，只是不計入。</p>
      ) : (
        <>
          <h3>{cal.ready ? '推算結果' : '參考範圍'}</h3>
          <div className="grid2">
            <Stat label="平均每日攝取" value={r0(cal.avgIntake!)} unit="kcal" />
            <Stat label="體重趨勢" value={signed(cal.kgPerWeek!, 2)} unit="kg/週" />
          </div>
          <p className="muted" style={{ marginTop: 8 }}>每日消耗大約在 {range} kcal 之間。這個範圍只反映體重的波動，不含漏記。</p>
          {!cal.ready ? (
            <p className="note" role="status">資料還沒累積到可以調整計畫的程度，先當參考就好。</p>
          ) : sinceCal < CAL_INTERVAL ? (
            <p className="note" role="status">上次校正是 {lastCal}，滿 {CAL_INTERVAL} 天後（{addDays(lastCal!, CAL_INTERVAL)}）再評估。</p>
          ) : Math.abs(gap) <= CAL_CLOSE ? (
            <p className="note" role="status">推算值和目前採用的只差 {Math.abs(gap)} kcal，維持現狀即可。</p>
          ) : waiting ? (
            <div className="tdee-alert" role="status">
              {waiting === 'waist-down' ? <p>推算值比目前採用的低 {-gap} kcal，但腰圍在下降，代表體態正往好的方向走。先維持目前的熱量，不需要調低。</p>
                : waiting === 'weak' ? <p>推算值比目前採用的低 {-gap} kcal，但腰圍沒有上升、肌力在下滑，可能是吃不夠或恢復不足。先維持目前的熱量，不建議調低。</p>
                : waiting === 'no-waist' ? <p>推算值比目前採用的低 {-gap} kcal。體重上升可能是水分或肌肉，要有腰圍才能判斷：近 {CAL_WINDOW} 天至少量兩次、相隔 10 天以上，之後再決定要不要調低。</p>
                : waiting === 'deferred' ? <p>推算值比目前採用的低 {-gap} kcal。已延後到 {settings.calDeferUntil} 再評估，先維持目前的熱量。</p>
                : <>
                    <p>推算值比目前採用的低 {-gap} kcal，但腰圍持平、肌力在進步。建議先維持目前的熱量，{CAL_INTERVAL} 天後再看；到時候仍然偏低，才會建議調低。</p>
                    <button className="btn block" onClick={() => db.settings.update('main', { calDeferUntil: addDays(today, CAL_INTERVAL) })}>先維持，{CAL_INTERVAL} 天後再評估</button>
                  </>}
            </div>
          ) : (
            <>
              <p className="tdee-alert" role="status">
                依紀錄推算的每日消耗比目前採用的{gap > 0 ? '高' : '低'} {Math.abs(gap)} kcal。
                {Math.abs(gap) > CAL_FAR && '差距不小，先回頭核對飲食份量、油脂飲料和體重紀錄，再決定要不要調整。'}
                這次建議先調整 {signed(newTdee - settings.tdee, 0)} kcal，不按確認就不會改動任何數字。
              </p>
              {previewing ? (
                <div className="adjust-preview">
                  <h3>調整後的計畫</h3>
                  <ul className="list">
                    {rows.map(([label, from, to, unit]) => (
                      <li key={label}>
                        <span className="grow">{label}</span>
                        <span className="num">
                          {from} → <strong>{to}</strong> {unit}
                          {to !== from && <span className="muted">（{signed(to - from, 0)}）</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {next.notes.length > 0 && <ul className="planner-notes">{next.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
                  <p className="note">{hold ? '起始日不變' : '目標體重、起始日與里程碑都不變'}，只是把熱量算得更貼近你實際的消耗。調整會記入目標歷史，過去的飲食日誌仍然對照當時的目標。</p>
                  <div className="row" style={{ marginTop: 10 }}>
                    <button className="btn grow" onClick={() => setPreviewing(false)}>維持目前計畫</button>
                    <button className="btn primary grow" onClick={applyAdjust}>確認調整</button>
                  </div>
                </div>
              ) : (
                <button className="btn block" style={{ marginTop: 10 }} onClick={() => { setPreviewing(true); setMsg('') }}>預覽調整後的計畫</button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

/** 一次確認可能漏記或重複記錄的日子。不預先選好，由使用者決定；確認過的不再詢問。 */
function FlagReview({ days }: { days: FlaggedDay[] }) {
  const [choice, setChoice] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const chosen = days.filter((d) => choice[d.date] != null)

  async function save() {
    try {
      await markDays(chosen.map((d) => [d.date, choice[d.date]]))
      setError('')
    } catch {
      setError('儲存失敗，請再試一次。')
    }
  }

  return (
    <section className="flag-review" aria-labelledby="flag-title">
      <h3 id="flag-title">先確認 {days.length} 天的飲食紀錄</h3>
      <p className="note">這些日子和平常差很多。沒記完的日子會讓每日消耗被低估；如果當天真的吃這樣，就照實計入。</p>
      <ul>
        {days.map((d) => (
          <li key={d.date} role="group" aria-label={formatDate(d.date)}>
            <div>
              <strong>{formatDate(d.date)}</strong>
              <span className="num">{r0(d.kcal)} kcal · {REASON[d.reason]}</span>
            </div>
            <div className="flag-choices">
              <button type="button" className="btn small" aria-pressed={choice[d.date] === true} onClick={() => setChoice({ ...choice, [d.date]: true })}>確實吃這樣</button>
              <button type="button" className="btn small" aria-pressed={choice[d.date] === false} onClick={() => setChoice({ ...choice, [d.date]: false })}>{d.reason === 'high' ? '記錄有誤' : '有漏記'}</button>
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="planner-error" role="alert">{error}</p>}
      <button className="btn primary block" disabled={!chosen.length} onClick={save}>儲存確認（{chosen.length} / {days.length}）</button>
    </section>
  )
}
