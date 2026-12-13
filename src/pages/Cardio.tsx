import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Bar, Icon, NumInput, Stat } from '../components'
import { db, type CardioLog, type Exercise, type WorkoutSession } from '../db'
import {
  activityOf, CARDIO_ACTIVITIES, cardioAdvice, distanceOf, estimateKcal, gaitOf, pace, recentLowerBodySets, sessionLoad, settingText, speed,
} from '../cardio'
import { useSettings } from '../hooks'
import { addDays, formatDate, r1, weekStart, ymd } from '../nutrition'

const RPE_TEXT = ['', '非常輕鬆', '很輕鬆', '輕鬆', '可以聊天', '稍微喘', '有點吃力', '吃力', '很吃力', '非常吃力', '全力']
const LAST_ACTIVITY_KEY = 'cardio-last-activity'

export default function Cardio({ sessions, exercises }: { sessions: WorkoutSession[]; exercises: Exercise[] }) {
  const today = ymd(new Date())
  const settings = useSettings()
  const logs = useLiveQuery(() => db.cardioLogs.orderBy('date').reverse().toArray(), []) ?? []
  const weight = useLiveQuery(async () => {
    const all = await db.bodyLogs.orderBy('date').reverse().toArray()
    return all.find((l) => l.weight != null)?.weight
  }, [])

  const [date, setDate] = useState(today)
  const [activity, setActivity] = useState(() => localStorage.getItem(LAST_ACTIVITY_KEY) ?? 'treadmill')
  const [minutes, setMinutes] = useState(30)
  // 選填欄位用字串，空白代表沒填
  const [speedText, setSpeedText] = useState('')
  const [incline, setIncline] = useState('')
  const [level, setLevel] = useState('')
  const [distance, setDistance] = useState('')
  const [rpe, setRpe] = useState('')
  const [hr, setHr] = useState('')
  const [feedback, setFeedback] = useState('')

  const act = activityOf(activity)
  const has = (f: 'speed' | 'incline' | 'level' | 'distance') => act.fields.includes(f)
  const num = (s: string) => (s.trim() !== '' && Number(s) > 0 ? Number(s) : undefined)

  // 只帶入這個項目有的欄位
  const draft = {
    activity,
    minutes,
    speedKmh: has('speed') ? num(speedText) : undefined,
    inclinePct: has('incline') ? num(incline) : undefined,
    level: has('level') ? num(level) : undefined,
    distanceKm: has('distance') ? num(distance) : undefined,
    rpe: num(rpe),
  }
  const estDistance = distanceOf(draft)
  const kcal = estimateKcal(draft, weight)
  const kmh = speed(draft)
  const gait = gaitOf(draft)
  const { prev: sameSetting, advice } = cardioAdvice(logs, draft)

  // 同一項目最近一次的紀錄，供「沿用上次」
  const lastOfActivity = logs.find((l) => l.activity === activity)

  // 本週統計
  const monday = weekStart(today)
  const week = logs.filter((l) => l.date >= monday && l.date <= addDays(monday, 6))
  const weekMinutes = week.reduce((s, l) => s + l.minutes, 0)
  const weekKm = week.reduce((s, l) => s + (l.distanceKm ?? 0), 0)
  const goal = settings.weeklyCardioMinutes

  // 當天或前一天有大量下肢重訓時，提醒不要排跑步或登階（走路不提醒）
  const lowerSets = recentLowerBodySets(sessions, exercises, date)
  const legsTired = lowerSets >= 6 && (gait === 'run' || activity === 'stair')

  function chooseActivity(key: string) {
    setActivity(key)
    localStorage.setItem(LAST_ACTIVITY_KEY, key)
    setSpeedText('')
    setIncline('')
    setLevel('')
    setDistance('')
    setFeedback('')
  }

  /** 帶入上次同項目的設定與時間；心率和主觀強度每次不同，不帶 */
  function reuseLast(l: CardioLog) {
    setMinutes(l.minutes)
    setSpeedText(l.speedKmh != null ? String(l.speedKmh) : '')
    setIncline(l.inclinePct != null ? String(l.inclinePct) : '')
    setLevel(l.level != null ? String(l.level) : '')
    // 有速度的項目，距離由速度 × 時間帶出，不沿用上次存下來的估算值
    setDistance(l.speedKmh == null && l.distanceKm != null ? String(l.distanceKm) : '')
    setFeedback('')
  }

  async function save() {
    if (!date || minutes <= 0) return
    await db.cardioLogs.add({ date, ...draft, distanceKm: estDistance != null ? Math.round(estDistance * 100) / 100 : undefined, avgHr: num(hr) })
    setFeedback(`已記錄 ${act.label} ${minutes} 分鐘。`)
    setRpe('')
    setHr('')
    if (!has('speed')) setDistance('')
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
        {goal != null && goal > 0 && (
          <div className="macro">
            <div className="row between">
              <span>每週目標</span>
              <span className="num muted">{Math.round(weekMinutes)} / {goal} 分鐘</span>
            </div>
            <Bar value={weekMinutes} max={goal} />
          </div>
        )}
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
            <select value={activity} onChange={(e) => chooseActivity(e.target.value)}>
              {CARDIO_ACTIVITIES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            </select>
          </label>
        </div>

        {lastOfActivity && (
          <button className="btn block" style={{ marginTop: 10 }} onClick={() => reuseLast(lastOfActivity)}>
            沿用上次（{lastOfActivity.date.slice(5)}：{[settingText(lastOfActivity), `${lastOfActivity.minutes} 分鐘`].filter(Boolean).join(' · ')}）
          </button>
        )}

        <div className="grid2" style={{ marginTop: 10 }}>
          {has('speed') && (
            <label className="field">
              速度 km/h
              <input type="number" inputMode="decimal" step="0.1" min="0" placeholder="例：4.0" value={speedText} onChange={(e) => setSpeedText(e.target.value)} />
            </label>
          )}
          {has('incline') && (
            <label className="field">
              坡度 %
              <input type="number" inputMode="decimal" step="0.5" min="0" placeholder="平地留空" value={incline} onChange={(e) => setIncline(e.target.value)} />
            </label>
          )}
          {has('level') && (
            <label className="field">
              阻力等級
              <input type="number" inputMode="decimal" step="1" min="0" placeholder="選填" value={level} onChange={(e) => setLevel(e.target.value)} />
            </label>
          )}
          <label className="field">
            時間 分鐘
            <NumInput value={minutes} onChange={setMinutes} />
          </label>
          {has('distance') && (
            <label className="field">
              距離 km
              <input
                type="number" inputMode="decimal" step="0.1" min="0"
                placeholder={has('speed') ? (estDistance != null ? `估算 ${r1(estDistance)}` : '由速度帶出') : '選填'}
                value={distance}
                onChange={(e) => setDistance(e.target.value)}
              />
            </label>
          )}
          <label className="field">
            平均心率
            <input type="number" inputMode="numeric" min="0" placeholder="選填" value={hr} onChange={(e) => setHr(e.target.value)} />
          </label>
          <label className="field">
            主觀強度
            <select value={rpe} onChange={(e) => setRpe(e.target.value)}>
              <option value="">不填</option>
              {RPE_TEXT.slice(1).map((t, i) => <option key={i + 1} value={i + 1}>{i + 1}　{t}</option>)}
            </select>
          </label>
        </div>
        {has('speed') && (
          <p className="note">距離由速度 × 時間帶出。中途調過速度的話，直接填機台顯示的總距離。坡度若機台顯示的是等級，照填即可，但消耗估算會不準。</p>
        )}

        <div className="grid2" style={{ marginTop: 12 }}>
          <Stat label={has('speed') && !num(distance) ? '估算距離' : '距離'} value={estDistance != null ? r1(estDistance) : '—'} unit={estDistance != null ? 'km' : undefined} />
          <Stat label="平均配速" value={pace(draft) || '—'} unit={pace(draft) ? '/km' : undefined} />
          <Stat label="訓練負荷（時間 × 強度）" value={String(sessionLoad(draft) ?? '—')} />
          <Stat label="粗估消耗" value={kcal != null ? String(kcal) : '—'} unit={kcal != null ? 'kcal' : undefined} />
        </div>
        {kmh != null && gait && <p className="note">以時速 {r1(kmh)} km/h 判定為{gait === 'walk' ? '走路' : '跑步'}。</p>}

        {sameSetting && (
          <p className="cardio-compare" role="status">
            上次同樣設定（{sameSetting.date.slice(5)}，{sameSetting.minutes} 分鐘）：
            {[sameSetting.avgHr && `心率 ${sameSetting.avgHr}`, sameSetting.rpe && `主觀強度 ${sameSetting.rpe}`].filter(Boolean).join('、') || '沒有填心率或主觀強度'}
            。
            {/* 這次有填的話，直接算出和上次的差距：同樣設定下心率或強度變低，就是體能進步 */}
            {num(hr) != null && sameSetting.avgHr != null && num(hr) !== sameSetting.avgHr && `這次心率${num(hr)! < sameSetting.avgHr ? '低' : '高'}了 ${Math.abs(num(hr)! - sameSetting.avgHr)} 下。`}
            {num(rpe) != null && sameSetting.rpe != null && num(rpe) !== sameSetting.rpe && `這次主觀強度${num(rpe)! < sameSetting.rpe ? '降' : '升'}了 ${Math.abs(num(rpe)! - sameSetting.rpe)} 級。`}
            {advice}
          </p>
        )}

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
                    settingText(l),
                    !l.speedKmh && pace(l) && `配速 ${pace(l)}`,
                    l.rpe && `強度 ${l.rpe}`,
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
