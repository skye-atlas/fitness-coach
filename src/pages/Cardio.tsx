import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Bar, Icon, NumInput, Stat } from '../components'
import { db, type CardioLog, type Exercise, type WorkoutSession } from '../db'
import {
  activityOf, CARDIO_ACTIVITIES, cardioAdvice, distanceOf, distanceText, estimateKcal, gaitOf, hasActualDistance, isCardio, paceOf,
  recentLowerBodySets, sessionLoad, settingText, speed,
} from '../cardio'
import { useSettings } from '../hooks'
import CardioPerformance from './CardioPerformance'
import { addDays, formatDate, r1, ymd } from '../nutrition'

const RPE_TEXT = ['', '非常輕鬆', '很輕鬆', '輕鬆', '可以聊天', '稍微喘', '有點吃力', '吃力', '很吃力', '非常吃力', '全力']
const LAST_ACTIVITY_KEY = 'cardio-last-activity'
const DRAFT_KEY = 'cardio-draft'

const emptyForm = (date: string) => ({ date, minutes: 30, speedText: '', incline: '', level: '', distance: '', rpe: '', hr: '' })
type Settings = Pick<ReturnType<typeof emptyForm>, 'minutes' | 'speedText' | 'incline' | 'level'>
type CardioForm = ReturnType<typeof emptyForm> & { previousSettings?: Settings }

/** 各項目可各自暫存一份，限同一天、同一個瀏覽器分頁。 */
function readDrafts(today: string): Record<string, CardioForm> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null')
    if (saved?.today === today && saved.forms) return saved.forms
  } catch { /* 停用暫存時仍可記錄 */ }
  return {}
}

function writeDraft(today: string, key: string, draft?: CardioForm) {
  const forms = readDrafts(today)
  if (draft) forms[key] = draft
  else delete forms[key]
  try {
    if (Object.keys(forms).length) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ today, forms }))
    else sessionStorage.removeItem(DRAFT_KEY)
  } catch { /* 不影響已存入資料庫的紀錄 */ }
}

export default function Cardio({ sessions, exercises, today }: { sessions: WorkoutSession[]; exercises: Exercise[]; today: string }) {
  const settings = useSettings()
  const logs = useLiveQuery(() => db.cardioLogs.orderBy('date').reverse().toArray(), []) ?? []
  const weight = useLiveQuery(async () => {
    const all = await db.bodyLogs.orderBy('date').reverse().toArray()
    return all.find((l) => l.weight != null)?.weight
  }, [])

  const [activity, setActivity] = useState(() => localStorage.getItem(LAST_ACTIVITY_KEY) ?? 'treadmill')
  const [form, setForm] = useState<CardioForm>(() => readDrafts(today)[activity] ?? emptyForm(today))
  const { date, minutes, speedText, incline, level, distance, rpe, hr } = form
  const [detailed, setDetailed] = useState(!!(form.hr || form.distance))
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [saveError, setSaveError] = useState('')
  const [removed, setRemoved] = useState<CardioLog | null>(null)
  const [removeError, setRemoveError] = useState('')
  useEffect(() => {
    if (!removed) return
    const timer = window.setTimeout(() => setRemoved(null), 12000)
    return () => clearTimeout(timer)
  }, [removed])

  function edit(patch: Partial<CardioForm>) {
    const next = { ...form, ...patch }
    setForm(next)
    setFeedback('')
    setSaveError('')
    writeDraft(today, activity, next)
  }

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
    // 划船、游泳以公尺輸入，儲存時換成公里
    distanceKm: has('distance') && num(distance) != null ? num(distance)! / (act.meters ? 1000 : 1) : undefined,
    rpe: num(rpe),
  }
  const estDistance = distanceOf(draft)
  const kcal = estimateKcal(draft, weight)
  const kmh = speed(draft)
  const gait = gaitOf(draft)
  const paceNow = paceOf(draft)
  const actual = hasActualDistance(draft)
  const showPace = has('distance') && act.paceUnit !== 'none'

  // 項目選單：最近用過的排前面
  const recentKeys = [...new Set(logs.map((l) => l.activity))].filter((k) => CARDIO_ACTIVITIES.some((a) => a.key === k)).slice(0, 4)
  const otherActivities = CARDIO_ACTIVITIES.filter((a) => !recentKeys.includes(a.key))
  const { prev: sameSetting, advice } = cardioAdvice(logs, draft, date)

  // 補登也只參考所選日期之前的同類紀錄。保留這次手填的心率、距離和強度。
  const last = date && date <= today && logs.find(l => l.activity === activity && l.date < date
    && Number.isFinite(l.minutes) && l.minutes > 0)
  function toggleSettings() {
    if (form.previousSettings) {
      edit({ ...form.previousSettings, previousSettings: undefined })
    } else if (last) {
      edit({
        previousSettings: { minutes, speedText, incline, level },
        minutes: last.minutes,
        speedText: has('speed') ? String(last.speedKmh ?? '') : '',
        incline: has('incline') ? String(last.inclinePct ?? '') : '',
        level: has('level') ? String(last.level ?? '') : '',
      })
    }
  }

  // 最近 7 天（含今天），和首頁的即時進度一致。
  const monday = addDays(today, -6)
  const weekAll = logs.filter((l) => l.date >= monday && l.date <= today)
  // 伸展／活動度不計入有氧次數、時間與負荷
  const week = weekAll.filter((l) => isCardio(l.activity))
  const weekMinutes = week.reduce((s, l) => s + l.minutes, 0)
  const recoveryMinutes = weekAll.reduce((s, l) => s + (isCardio(l.activity) ? 0 : l.minutes), 0)
  const weekLoad = week.reduce((s, l) => s + (sessionLoad(l) ?? 0), 0)
  const noRpe = week.filter((l) => sessionLoad(l) == null).length
  // 各項目的時間分布，時間多的排前面（不同運動的距離不能相加，所以只比時間）
  const byActivity = [...week.reduce((m, l) => m.set(l.activity, (m.get(l.activity) ?? 0) + l.minutes), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  const goal = settings.weeklyCardioMinutes

  // 當天或前一天有大量下肢重訓時，提醒不要排跑步或登階（走路不提醒）
  const lowerSets = date ? recentLowerBodySets(sessions, exercises, date) : 0
  const legsTired = lowerSets >= 6 && (gait === 'run' || activity === 'stair')

  function chooseActivity(key: string) {
    setActivity(key)
    localStorage.setItem(LAST_ACTIVITY_KEY, key)
    const next = readDrafts(today)[key] ?? emptyForm(date)
    setForm(next)
    setDetailed(!!(next.hr || next.distance))
    setFeedback('')
    setSaveError('')
  }

  function validate() {
    if (!date || date > ymd(new Date())) return '日期請選今天或更早。'
    if (!Number.isFinite(minutes) || minutes <= 0) return '時間請填大於 0 的分鐘數。'
    if (hr && (!Number.isInteger(Number(hr)) || Number(hr) <= 0)) return '平均心率請填大於 0 的整數，或留空。'
    if (rpe && (!Number.isInteger(Number(rpe)) || Number(rpe) < 1 || Number(rpe) > 10)) return '主觀強度請選 1 到 10。'
    for (const [label, value] of [['速度', speedText], ['坡度', incline], ['阻力等級', level], ['距離', distance]]) {
      if (value && (!Number.isFinite(Number(value)) || Number(value) < 0)) return label + '不可為負數。'
    }
    if (estDistance != null && !Number.isFinite(estDistance * 1000)) return '請核對速度、時間和距離。'
    return ''
  }
  const error = validate()

  async function save() {
    if (saving || feedback || validate()) return
    setSaving(true)
    setSaveError('')
    try {
      await db.cardioLogs.add({ date, ...draft, distanceKm: estDistance != null ? Math.round(estDistance * 1000) / 1000 : undefined, avgHr: num(hr) })
      writeDraft(today, activity)
      setFeedback(`已記錄 ${act.label} ${minutes} 分鐘。`)
      setForm({ ...form, rpe: '', hr: '', distance: '' })
    } catch {
      setSaveError('儲存失敗，請再試一次。')
    } finally {
      setSaving(false)
    }
  }

  async function remove(log: CardioLog) {
    setRemoveError('')
    try {
      await db.cardioLogs.delete(log.id)
      setRemoved(log)
      setFeedback('')
    } catch {
      setRemoveError('刪除失敗，請再試一次。')
    }
  }

  async function undoRemove() {
    if (!removed) return
    try {
      await db.cardioLogs.add(removed)
      setRemoved(null)
      setRemoveError('')
    } catch {
      setRemoveError('無法復原，請檢查紀錄後重試。')
    }
  }

  return (
    <>
      <section className="card cardio-week" aria-label="近 7 天有氧">
        <div className="row between">
          <h2>近 7 天有氧</h2>
          <span className="cardio-tally num">
            <strong>{Math.round(weekMinutes)}</strong>
            {goal != null && goal > 0 && ` / ${goal}`} 分鐘
          </span>
        </div>
        {goal != null && goal > 0 && <Bar value={weekMinutes} max={goal} />}
        {recoveryMinutes > 0 && <p className="note">另有伸展／活動度 {Math.round(recoveryMinutes)} 分鐘，不計入有氧目標。</p>}
        {!!week.length && <details>
          <summary>時間分布與訓練負荷 · {week.length} 次</summary>
          {byActivity.map(([key, min]) => (
            <div className="macro" key={key}>
              <div className="row between">
                <span>{activityOf(key).label}</span>
                <span className="num">{Math.round(min)} 分鐘</span>
              </div>
              <Bar value={min} max={weekMinutes} />
            </div>
          ))}
          <p className="note">訓練負荷 {weekLoad || '—'}（時間 × 主觀強度）。{noRpe > 0 && `有 ${noRpe} 筆沒填強度，未計入。`}</p>
        </details>}
      </section>

      <section className="card cardio-form">
        <div className="cardio-form-head">
          <h2>記錄有氧</h2>
          {!feedback && (form.previousSettings || last) && (
            <button type="button" className="apply-settings" disabled={saving} onClick={toggleSettings}>
              {form.previousSettings ? '還原設定' : last && `套用上次設定 · ${last.date.slice(5)}`}
            </button>
          )}
        </div>
        <div className="row">
          <label className="field grow">
            日期
            <input type="date" value={date} max={today}
              onChange={(e) => edit({ ...form.previousSettings, previousSettings: undefined, date: e.target.value })} />
          </label>
          <label className="field grow">
            項目
            <select value={activity} onChange={(e) => chooseActivity(e.target.value)}>
              {recentKeys.length > 0 ? (
                <>
                  <optgroup label="最近使用">
                    {recentKeys.map((k) => <option key={k} value={k}>{activityOf(k).label}</option>)}
                  </optgroup>
                  <optgroup label="其他項目">
                    {otherActivities.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
                  </optgroup>
                </>
              ) : CARDIO_ACTIVITIES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            </select>
          </label>
        </div>
        <div className="grid2" style={{ marginTop: 10 }}>
          <label className="field">
            時間 分鐘
            <NumInput value={minutes} onChange={(value) => edit({ minutes: value })} />
          </label>
          <label className="field">
            主觀強度（選填）
            <select value={rpe} onChange={(e) => edit({ rpe: e.target.value })}>
              <option value="">不填</option>
              {RPE_TEXT.slice(1).map((t, i) => <option key={i + 1} value={i + 1}>{i + 1}　{t}</option>)}
            </select>
          </label>
          {has('speed') && (
            <label className="field">
              速度 km/h
              <input type="number" inputMode="decimal" step="0.1" min="0" placeholder="例：4.0" value={speedText} onChange={(e) => edit({ speedText: e.target.value })} />
            </label>
          )}
          {has('incline') && (
            <label className="field">
              坡度 %
              <input type="number" inputMode="decimal" step="0.5" min="0" placeholder="平地留空" value={incline} onChange={(e) => edit({ incline: e.target.value })} />
            </label>
          )}
          {has('level') && (
            <label className="field">
              阻力等級
              <input type="number" inputMode="decimal" step="1" min="0" placeholder="選填" value={level} onChange={(e) => edit({ level: e.target.value })} />
            </label>
          )}
        </div>
        {!isCardio(activity) && <p className="note">伸展屬於恢復活動，不計入有氧負荷或每週目標。</p>}
        <details className="cardio-extra" open={detailed} onToggle={e => setDetailed(e.currentTarget.open)}>
          <summary>
            詳細紀錄
            <span>{[
              has('distance') && (distance ? distance + (act.meters ? ' m' : ' km') : '距離'),
              hr ? hr + ' 下／分' : '心率', '消耗估算',
            ].filter(Boolean).join(' · ')}</span>
          </summary>
          <div className="grid2">
            {has('distance') && (
              <label className="field">
                {has('speed') ? '實際距離 km' : act.meters ? '距離 公尺' : '距離 km'}
                <input
                  type="number" inputMode="decimal" step={act.meters ? '50' : '0.1'} min="0"
                  placeholder={has('speed') ? (estDistance != null ? `估算 ${r1(estDistance)}` : '由速度帶出') : '選填'}
                  value={distance}
                  onChange={(e) => edit({ distance: e.target.value })}
                />
              </label>
            )}
            <label className="field">
              平均心率
              <input type="number" inputMode="numeric" min="1" placeholder="選填" value={hr} onChange={(e) => edit({ hr: e.target.value })} />
            </label>
          </div>
          {has('speed') && (
            <p className="note">距離沒填時由速度 × 時間估算。中途調過速度的話，填機台顯示的總距離，配速和消耗就會改用實際的平均速度計算。坡度若機台顯示的是等級，照填即可，但消耗估算會不準。</p>
          )}

          <div className="grid2" style={{ marginTop: 12 }}>
            {has('distance') && (
              <Stat
                label={has('speed') && !num(distance) ? '估算距離' : '距離'}
                value={estDistance != null ? (act.meters ? String(Math.round(estDistance * 1000)) : r1(estDistance)) : '—'}
                unit={estDistance != null ? (act.meters ? 'm' : 'km') : undefined}
              />
            )}
            {showPace && <Stat label={actual || !has('speed') ? '平均配速' : '估算配速'} value={paceNow.text || '—'} unit={paceNow.text ? paceNow.unit : undefined} />}
            {has('distance') && act.paceUnit === 'none' && <Stat label="平均速度" value={kmh != null ? r1(kmh) : '—'} unit={kmh != null ? 'km/h' : undefined} />}
            {isCardio(activity) && <Stat label="訓練負荷（時間 × 強度）" value={String(sessionLoad(draft) ?? '—')} />}
            <Stat label="粗估消耗" value={kcal != null ? String(kcal) : '—'} unit={kcal != null ? 'kcal' : undefined} />
          </div>
          {kmh != null && gait && <p className="note">以{actual ? '實際平均' : ''}時速 {r1(kmh)} km/h 判定為{gait === 'walk' ? '走路' : '跑步'}。</p>}

          <p className="note">
            {weight == null && '記錄體重後才會顯示消耗估算。'}
            消耗估算僅供參考。每日消耗已含活動量，運動熱量不再加回攝取目標。
          </p>
        </details>

        {!error && !feedback && sameSetting && isCardio(activity) && (
          <p className="cardio-compare" role="status">
            上次同樣設定、時長相近（{sameSetting.date.slice(5)}，{sameSetting.minutes} 分鐘）：
            {[sameSetting.avgHr && `心率 ${sameSetting.avgHr}`, sameSetting.rpe && `主觀強度 ${sameSetting.rpe}`].filter(Boolean).join('、') || '沒有填心率或主觀強度'}
            。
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
        {(error || saveError) && <p className="note" role="alert">{error || saveError}</p>}
        <button className="btn primary block" disabled={!!error || saving || !!feedback} onClick={save}>儲存有氧紀錄</button>
        {feedback && <p className="set-feedback" role="status">✓ {feedback} <button className="btn small" onClick={() => setFeedback('')}>再記一筆</button></p>}
      </section>

      <CardioPerformance logs={logs} today={today} activity={activity} />

      <section className="card">
        <h2>有氧紀錄</h2>
        {removeError && <p className="note" role="alert">{removeError}</p>}
        {removed && (
          <div className="undo-meal" role="status">
            <span>已刪除 {formatDate(removed.date)} 的{activityOf(removed.activity).label} {removed.minutes} 分鐘。</span>
            <button className="btn small" onClick={undoRemove}>復原刪除</button>
          </div>
        )}
        <ul className="list">
          {logs.slice(0, 40).map((l) => (
            <li key={l.id}>
              <div className="grow">
                <strong>{activityOf(l.activity).label}</strong>
                <div className="sub">
                  {[
                    formatDate(l.date),
                    settingText(l),
                    activityOf(l.activity).paceUnit === 'none'
                      ? !l.speedKmh && speed(l) != null && `均速 ${r1(speed(l)!)} km/h`
                      : (!l.speedKmh || hasActualDistance(l)) && paceOf(l).text && `配速 ${paceOf(l).text}${paceOf(l).unit}`,
                    l.rpe && `強度 ${l.rpe}`,
                    l.avgHr && `心率 ${l.avgHr}`,
                  ].filter(Boolean).join(' · ')}
                </div>
              </div>
              <span className="num" style={{ textAlign: 'right' }}>
                {l.minutes} 分{l.distanceKm ? ` · ${distanceText(l.activity, l.distanceKm)}` : ''}
              </span>
              <button className="icon-btn" aria-label={`刪除 ${l.date} 的${activityOf(l.activity).label}`} onClick={() => remove(l)}>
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
