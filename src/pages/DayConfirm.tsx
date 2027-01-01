import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { db, type MealType } from '../db'
import { goalsOn } from '../goals'
import { useSettings } from '../hooks'
import { writeDayMark } from '../meals'
import { addDays, CAL_WINDOW, formatDate, PARTIAL_RATIO, r0, unconfirmedDays, ymd, type UnconfirmedDay } from '../nutrition'

const MAIN_MEALS: [MealType, string][] = [['breakfast', '早餐'], ['lunch', '午餐'], ['dinner', '晚餐']]
type Answer = { date: string; dietDone: boolean }

/** 區分漏記和明確表示沒吃。 */
function mealsText(d: UnconfirmedDay, skipped: MealType[] = []): string {
  const has = MAIN_MEALS.filter(([k]) => d.meals.has(k)).map(([, label]) => label)
  if (d.meals.has('snack')) has.push('點心')
  const uneaten = MAIN_MEALS.filter(([k]) => skipped.includes(k)).map(([, label]) => label)
  if (skipped.includes('snack')) uneaten.push('點心')
  const missing = MAIN_MEALS.filter(([k]) => !d.meals.has(k) && !skipped.includes(k)).map(([, label]) => label)
  return [has.join('、'), uneaten.length && uneaten.join('、') + '未食用', missing.length && missing.join('、') + '尚未記錄'].filter(Boolean).join('，')
}

/**
 * 詢問過去的日子飲食是否記完：昨天單獨問，更早的可以一次補確認。
 * 確認過的日子才會計入每週回顧和每日消耗的推算。保留上一次送出的結果供復原。
 */
export default function DayConfirm({ onOpenDay }: { onOpenDay: (date: string) => void }) {
  const today = ymd(new Date())
  const yesterday = addDays(today, -1)
  const settings = useSettings()
  const data = useLiveQuery(async () => {
    const [logs, marks, history] = await Promise.all([
      db.mealLogs.where('date').between(addDays(today, -(CAL_WINDOW - 1)), yesterday, true, true).toArray(),
      db.dayMarks.toArray(),
      db.goalHistory.toArray(),
    ])
    const skipped = new Map(marks.map(m => [m.date, m.skippedMeals]))
    return { days: unconfirmedDays(logs, marks, today), history, skipped }
  }, [today])
  /** 使用者改過的勾選；沒改過的用預設值 */
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [msg, setMsg] = useState('')
  const [deferred, setDeferred] = useState(false)
  const [reopened, setReopened] = useState(false)
  const [latest, setLatest] = useState<Answer[]>([])
  const [busy, setBusy] = useState(false)
  const result = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    // 長清單送出後收合，讓結果與復原入口仍留在視窗內。
    if (msg) result.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [msg])

  if (!data) return null
  const last = data.days.find((d) => d.date === yesterday)
  const older = data.days.filter((d) => d.date !== yesterday)
  if (!last && !older.length && !latest.length && !msg) return null

  const goalOf = (d: UnconfirmedDay) => goalsOn(d.date, data.history, settings).kcalGoal
  // 三餐都有交代、熱量也不算太低的先勾好；是否正確仍由使用者看過再送出
  const likely = (d: UnconfirmedDay) => MAIN_MEALS.every(([k]) => d.meals.has(k) || data.skipped.get(d.date)?.includes(k)) && d.kcal >= goalOf(d) * PARTIAL_RATIO
  const isPicked = (d: UnconfirmedDay) => picked[d.date] ?? likely(d)
  const count = older.filter(isPicked).length

  async function answer(days: Answer[], done: string) {
    setBusy(true)
    try {
      // 一次送出的日期一起儲存。別頁已確認或刪光的日子不能被這張舊表單蓋過。
      await db.transaction('rw', db.dayMarks, db.mealLogs, async () => {
        const current = await db.dayMarks.bulkGet(days.map(d => d.date))
        const dates = new Set(await db.mealLogs.where('date').anyOf(days.map(d => d.date)).keys())
        if (current.some(m => m?.dietDone != null) || days.some(d => !dates.has(d.date))) throw new Error()
        await db.dayMarks.bulkPut(days.map((day, i) => ({ ...current[i], ...day })))
      })
      setLatest(days)
      setMsg(done)
    } catch {
      setMsg('未能儲存，請核對最新日誌後重試。')
    } finally {
      setBusy(false)
    }
  }

  async function undo() {
    setBusy(true)
    try {
      const dates = latest.map(d => d.date)
      await db.transaction('rw', db.dayMarks, async () => {
        const current = await db.dayMarks.bulkGet(dates)
        if (current.some((mark, i) => mark?.dietDone !== latest[i].dietDone)) throw new Error()
        // 復原只撤銷這次的回答，不動各餐的未食用標記。
        for (const mark of current) if (mark) await writeDayMark({ ...mark, dietDone: undefined })
      })
      setLatest([])
      setDeferred(false)
      setReopened(true)
      setMsg('已復原，這些日期尚未確認。')
    } catch {
      setMsg('無法復原，請到飲食日誌核對各日狀態。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section id="day-confirm" className="card home-sticker-card day-confirm" aria-labelledby="day-confirm-title">
      <h2 id="day-confirm-title">{last ? '昨天的飲食記完了嗎？' : older.length ? '這幾天的飲食記完了嗎？' : '飲食確認結果'}</h2>
      {msg && <p ref={result} className="note" role="status">{msg}</p>}
      {latest.length > 0 && (
        <>
          {latest[0].date !== yesterday && (
            <details>
              <summary>查看剛才的選擇</summary>
              <ul className="list">
                {latest.map(d => <li key={d.date}><span className="grow">{formatDate(d.date)}</span>{d.dietDone ? '計入' : '略過'}</li>)}
              </ul>
            </details>
          )}
          <button type="button" className="btn block" disabled={busy} onClick={undo}>
            {latest[0].date === yesterday ? '復原昨天的回答' : '復原並重新勾選'}
          </button>
        </>
      )}
      {last && (
        <>
          <p>{formatDate(last.date)}：{r0(last.kcal)} kcal，記了{mealsText(last, data.skipped.get(last.date))}。</p>
          <button className="btn primary block" disabled={busy} onClick={() => answer([{ date: last.date, dietDone: true }], '昨天已確認記完，會計入推算。')}>都記完了</button>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn grow" onClick={() => onOpenDay(last.date)}>有漏記，去補</button>
            <button className="btn grow" disabled={busy} onClick={() => answer([{ date: last.date, dietDone: false }], '昨天不會計入推算。之後補齊了，可以到飲食日誌改成已記完。')}>沒記完，略過</button>
          </div>
        </>
      )}
      {older.length > 0 && deferred && (
        <button type="button" className="btn block" onClick={() => { setDeferred(false); setReopened(true) }}>繼續確認 {older.length} 天</button>
      )}
      {older.length > 0 && !deferred && (
        <details className="day-confirm-older" open={!last || reopened || undefined}>
          <summary>{last ? `更早還有 ${older.length} 天沒確認` : `有 ${older.length} 天沒確認`}</summary>
          <p className="note">三餐都已記錄或標記未食用，且熱量達當日目標 {Math.round(PARTIAL_RATIO * 100)}% 才會預先勾選。請勾選已記完的日子。送出後，沒勾的會略過，不再提醒。</p>
          <ul className="list">
            {older.map((d) => (
              <li key={d.date}>
                <label className="grow">
                  <input type="checkbox" disabled={busy} checked={isPicked(d)} onChange={(e) => setPicked({ ...picked, [d.date]: e.target.checked })} />
                  <span>
                    <strong>{formatDate(d.date)}</strong>
                    <span className="sub">{r0(d.kcal)} / {goalOf(d)} kcal · {mealsText(d, data.skipped.get(d.date))}</span>
                  </span>
                </label>
                <button className="btn small" aria-label={`查看 ${formatDate(d.date)} 的日誌`} onClick={() => onOpenDay(d.date)}>查看</button>
              </li>
            ))}
          </ul>
          <button
            className="btn primary block" disabled={busy}
            onClick={() => answer(older.map((d) => ({ date: d.date, dietDone: isPicked(d) })), `已計入 ${count} 天、略過 ${older.length - count} 天。`)}
          >
            計入 {count} 天、略過 {older.length - count} 天
          </button>
          <button type="button" className="btn block" style={{ marginTop: 8 }} disabled={busy} onClick={() => setDeferred(true)}>稍後回答</button>
        </details>
      )}
      <p className="note">確認記完的日子，才會計入每週回顧和每日消耗的推算。</p>
    </section>
  )
}
