import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon, NumInput, Stat } from '../components'
import { db, type Exercise, type WorkoutSession } from '../db'
import { activityOf, CARDIO_ACTIVITIES, estimateKcal, pace, recentLowerBodySets, sessionLoad, speed } from '../cardio'
import { addDays, formatDate, r1, weekStart, ymd } from '../nutrition'

const RPE_TEXT = ['', '非常輕鬆', '很輕鬆', '輕鬆', '可以聊天', '稍微喘', '有點吃力', '吃力', '很吃力', '非常吃力', '全力']

export default function Cardio({ sessions, exercises }: { sessions: WorkoutSession[]; exercises: Exercise[] }) {
  const today = ymd(new Date())
  const logs = useLiveQuery(() => db.cardioLogs.orderBy('date').reverse().toArray(), []) ?? []
  const weight = useLiveQuery(async () => {
    const all = await db.bodyLogs.orderBy('date').reverse().toArray()
    return all.find((l) => l.weight != null)?.weight
  }, [])

  const [date, setDate] = useState(today)
  const [activity, setActivity] = useState('run')
  const [minutes, setMinutes] = useState(30)
  const [distance, setDistance] = useState('')
  const [rpe, setRpe] = useState(4)
  const [hr, setHr] = useState('')
  const [feedback, setFeedback] = useState('')

  const act = activityOf(activity)
  const num = (s: string) => (s.trim() !== '' && Number(s) > 0 ? Number(s) : undefined)
  const entry = { date, activity, minutes, distanceKm: act.distance ? num(distance) : undefined, rpe, avgHr: num(hr) }
  const kcal = estimateKcal(entry, weight)
  const kmh = speed(entry)

  // 本週統計
  const monday = weekStart(today)
  const week = logs.filter((l) => l.date >= monday && l.date <= addDays(monday, 6))
  const weekMinutes = week.reduce((s, l) => s + l.minutes, 0)
  const weekKm = week.reduce((s, l) => s + (l.distanceKm ?? 0), 0)

  // 當天或前一天有大量下肢重訓時，提醒不要排高強度
  const lowerSets = recentLowerBodySets(sessions, exercises, date)
  const legsTired = lowerSets >= 6 && ['run', 'treadmill', 'stair'].includes(activity)

  async function save() {
    if (!date || minutes <= 0) return
    await db.cardioLogs.add(entry)
    setFeedback(`已記錄 ${act.label} ${minutes} 分鐘。`)
    setDistance('')
    setHr('')
  }

  return (
    <>
      <section className="card">
        <h2>本週有氧</h2>
        <div className="grid3">
          <Stat label="次數" value={String(week.length)} unit="次" />
          <Stat label="總時間" value={String(Math.round(weekMinutes))} unit="分" />
          <Stat label="總距離" value={r1(weekKm)} unit="km" />
        </div>
      </section>

      <section className="card">
        <h2>記錄有氧</h2>
        <div className="row">
          <label className="field grow">
            日期
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field grow">
            項目
            <select value={activity} onChange={(e) => setActivity(e.target.value)}>
              {CARDIO_ACTIVITIES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            </select>
          </label>
        </div>
        <div className="grid3" style={{ marginTop: 10 }}>
          <label className="field">
            時間 分鐘
            <NumInput value={minutes} onChange={setMinutes} />
          </label>
          {act.distance && (
            <label className="field">
              距離 km
              <input type="number" inputMode="decimal" step="0.1" min="0" placeholder="選填" value={distance} onChange={(e) => setDistance(e.target.value)} />
            </label>
          )}
          <label className="field">
            平均心率
            <input type="number" inputMode="numeric" min="0" placeholder="選填" value={hr} onChange={(e) => setHr(e.target.value)} />
          </label>
        </div>
        <label className="field" style={{ marginTop: 12 }}>
          主觀強度 RPE：<strong style={{ color: 'var(--text)' }}>{rpe}</strong>（{RPE_TEXT[rpe]}）
          <input type="range" min={1} max={10} step={1} value={rpe} onChange={(e) => setRpe(Number(e.target.value))} />
        </label>

        <div className="grid2" style={{ marginTop: 12 }}>
          <Stat label="平均配速" value={pace(entry) || '—'} unit={pace(entry) ? '/km' : undefined} />
          <Stat label="平均速度" value={kmh ? r1(kmh) : '—'} unit={kmh ? 'km/h' : undefined} />
          <Stat label="訓練負荷（時間 × RPE）" value={String(sessionLoad(entry) ?? '—')} />
          <Stat label="粗估消耗" value={kcal != null ? String(kcal) : '—'} unit={kcal != null ? 'kcal' : undefined} />
        </div>

        {legsTired && (
          <p className="note" role="status" style={{ color: 'var(--protein)' }}>
            這兩天已做了 {lowerSets} 組下肢重訓，建議放慢速度，或改成快走、單車。
          </p>
        )}
        <button className="btn primary block" style={{ marginTop: 12 }} disabled={!date || minutes <= 0} onClick={save}>儲存有氧紀錄</button>
        {feedback && <p key={feedback} className="set-feedback" role="status">✓ {feedback}</p>}
        <p className="note">
          {weight == null && '記錄體重後才會顯示消耗估算。'}
          消耗熱量只是參考，不會加回每日可攝取熱量：TDEE 校正是由體重趨勢反推，已經包含運動消耗，再加一次會重複計算。
        </p>
      </section>

      <section className="card">
        <h2>有氧紀錄</h2>
        <ul className="list">
          {logs.slice(0, 40).map((l) => (
            <li key={l.id}>
              <div className="grow">
                <strong>{activityOf(l.activity).label}</strong>
                <div className="sub">
                  {[
                    formatDate(l.date),
                    pace(l) && `配速 ${pace(l)}`,
                    l.rpe && `RPE ${l.rpe}`,
                    l.avgHr && `心率 ${l.avgHr}`,
                  ].filter(Boolean).join(' · ')}
                </div>
              </div>
              <span className="num" style={{ textAlign: 'right' }}>
                {l.minutes} 分{l.distanceKm ? ` · ${r1(l.distanceKm)} km` : ''}
              </span>
              <button className="icon-btn" aria-label={`刪除 ${l.date} 的${activityOf(l.activity).label}`} onClick={() => db.cardioLogs.delete(l.id)}>
                <Icon name="trash" size={20} />
              </button>
            </li>
          ))}
          {!logs.length && <li className="muted">還沒有有氧紀錄。</li>}
        </ul>
      </section>
    </>
  )
}
