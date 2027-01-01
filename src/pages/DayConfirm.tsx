import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db, type MealType } from '../db'
import { goalsOn } from '../goals'
import { useSettings } from '../hooks'
import { addDays, CAL_WINDOW, formatDate, PARTIAL_RATIO, r0, unconfirmedDays, ymd, type UnconfirmedDay } from '../nutrition'

const MAIN_MEALS: [MealType, string][] = [['breakfast', '早餐'], ['lunch', '午餐'], ['dinner', '晚餐']]

/** 這天記了哪些餐，例如「早餐、午餐，沒有晚餐」 */
function mealsText(d: UnconfirmedDay): string {
  const has = MAIN_MEALS.filter(([k]) => d.meals.has(k)).map(([, label]) => label)
  if (d.meals.has('snack')) has.push('點心')
  const missing = MAIN_MEALS.filter(([k]) => !d.meals.has(k)).map(([, label]) => label)
  return `${has.join('、')}${missing.length ? `，沒有${missing.join('、')}` : ''}`
}

/**
 * 詢問過去的日子飲食是否記完：昨天單獨問，更早的可以一次補確認。
 * 確認過的日子才會計入每週回顧和每日消耗的推算。全部回答過就不顯示。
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
    return { days: unconfirmedDays(logs, marks, today), history }
  }, [today])
  /** 使用者改過的勾選；沒改過的用預設值 */
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [msg, setMsg] = useState('')

  if (!data) return null
  const last = data.days.find((d) => d.date === yesterday)
  const older = data.days.filter((d) => d.date !== yesterday)
  if (!last && !older.length) return msg ? <p className="feedback" role="status">{msg}</p> : null

  const goalOf = (d: UnconfirmedDay) => goalsOn(d.date, data.history, settings).kcalGoal
  // 三餐都有、熱量也不算太低的先勾好；是否正確仍由使用者看過再送出
  const likely = (d: UnconfirmedDay) => MAIN_MEALS.every(([k]) => d.meals.has(k)) && d.kcal >= goalOf(d) * PARTIAL_RATIO
  const isPicked = (d: UnconfirmedDay) => picked[d.date] ?? likely(d)
  const count = older.filter(isPicked).length

  async function answer(days: { date: string; dietDone: boolean }[], done: string) {
    try {
      await db.dayMarks.bulkPut(days)
      setMsg(done)
    } catch {
      setMsg('儲存失敗，請再試一次。')
    }
  }

  return (
    <section id="day-confirm" className="card home-sticker-card day-confirm" aria-labelledby="day-confirm-title">
      <h2 id="day-confirm-title">{last ? '昨天的飲食記完了嗎？' : '這幾天的飲食記完了嗎？'}</h2>
      {msg && <p className="note" role="status">{msg}</p>}
      {last && (
        <>
          <p>{formatDate(last.date)}：{r0(last.kcal)} kcal，記了{mealsText(last)}。</p>
          <button className="btn primary block" onClick={() => answer([{ date: last.date, dietDone: true }], '昨天已確認記完，會計入推算。')}>都記完了</button>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn grow" onClick={() => onOpenDay(last.date)}>有漏記，去補</button>
            <button className="btn grow" onClick={() => answer([{ date: last.date, dietDone: false }], '昨天不會計入推算。之後補齊了，可以到飲食日誌改成已記完。')}>沒記完，略過</button>
          </div>
        </>
      )}
      {older.length > 0 && (
        <details className="day-confirm-older" open={!last || undefined}>
          <summary>{last ? `更早還有 ${older.length} 天沒確認` : `有 ${older.length} 天沒確認`}</summary>
          <p className="note">勾選真的記完整的日子。三餐都有的已經先勾好，請看過再送出；沒勾的會當成沒記完，不計入推算。</p>
          <ul className="list">
            {older.map((d) => (
              <li key={d.date}>
                <label className="grow">
                  <input type="checkbox" checked={isPicked(d)} onChange={(e) => setPicked({ ...picked, [d.date]: e.target.checked })} />
                  <span>
                    <strong>{formatDate(d.date)}</strong>
                    <span className="sub">{r0(d.kcal)} / {goalOf(d)} kcal · {mealsText(d)}</span>
                  </span>
                </label>
                <button className="btn small" aria-label={`查看 ${formatDate(d.date)} 的日誌`} onClick={() => onOpenDay(d.date)}>查看</button>
              </li>
            ))}
          </ul>
          <button
            className="btn primary block"
            onClick={() => answer(older.map((d) => ({ date: d.date, dietDone: isPicked(d) })), `已確認：${count} 天計入推算，${older.length - count} 天不計入。`)}
          >
            {count ? `確認這 ${count} 天已記完` : '這幾天都沒記完'}
          </button>
        </details>
      )}
      <p className="note">確認記完的日子，才會計入每週回顧和每日消耗的推算。</p>
    </section>
  )
}
