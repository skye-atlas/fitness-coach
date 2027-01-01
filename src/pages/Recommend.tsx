import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { db, type Exercise, type WorkoutSession } from '../db'
import { addDays, daysBetween } from '../nutrition'
import { estimateMinutes, FOCUS_ZH, recommend, repsFor, toPlan, type Condition, type Focus } from '../recommend'
import { oneSet, previousRecord, progressionHint, sessionFor } from '../workout'

/** 今天選的身體狀態：當天有效，離開再回來不用重選 */
const CONDITION_KEY = 'train-condition'

function savedCondition(today: string): Condition {
  try {
    const v = JSON.parse(localStorage.getItem(CONDITION_KEY) ?? 'null') as { date: string; value: Condition } | null
    return v?.date === today && v.value === 'tired' ? 'tired' : 'normal'
  } catch {
    return 'normal'
  }
}

export default function Recommend(props: {
  exercises: Exercise[]
  sessions: WorkoutSession[]
  today: string
  onStart: (sessionId: number) => void
  /** 一進來就展開，例如從首頁按「排今天的課表」 */
  defaultOpen?: boolean
  /** 今天已經練完，這份是追加的 */
  extra?: boolean
  onCollapse?: () => void
}) {
  const { exercises, sessions, today, onStart, extra } = props
  const [open, setOpen] = useState(!!props.defaultOpen)
  const [focus, setFocus] = useState<Focus | 'auto'>('auto')
  const [minutes, setMinutes] = useState(45)
  const [condition, setCondition] = useState<Condition>(() => savedCondition(today))
  const [choices, setChoices] = useState<Record<number, number>>({})

  // 只需要昨天與今天的有氧紀錄
  const cardio = useLiveQuery(() => db.cardioLogs.where('date').between(addDays(today, -1), today, true, true).toArray(), [today])
  const rec = useMemo(
    () => recommend(exercises, sessions, today, focus, minutes, cardio ?? [], condition),
    [exercises, sessions, today, focus, minutes, cardio, condition],
  )

  // 換一個只變動該格。若紀錄同步後候選清單有變，避免同一個動作排進兩格。
  const selected = rec.slots.map((slot, i) => slot.candidates.find(c => c.id === choices[i]) ?? slot.candidates[0])
  const chosen = new Set(selected.map(c => c.id)).size === selected.length ? selected : rec.slots.map(s => s.candidates[0])

  const plan = toPlan(rec.slots, chosen, rec.light)
  const virtual = { id: -1, date: today }

  function change<T>(setter: (v: T) => void, v: T) {
    setter(v)
    setChoices({})
  }

  async function start() {
    if (!plan.length) return
    // 今天已經有紀錄就把這份課表接在後面，一天一筆
    const id = await sessionFor(today, plan, `推薦課表・${FOCUS_ZH[rec.focus]}${rec.light ? '（減量）' : ''}`)
    onStart(id)
  }

  if (!open) {
    return (
      <section className="card">
        <h2>今日課表推薦</h2>
        <p className="muted">依近 7 天的訓練量，從你的動作清單排一份訓練。</p>
        <button className="btn block" onClick={() => setOpen(true)}>幫我排今天的課表</button>
      </section>
    )
  }

  return (
    <section className="card" style={{ borderColor: 'var(--accent)' }}>
      <div className="row between">
        <h2>{extra ? '追加訓練' : '今日課表推薦'}</h2>
        <button className="btn small" onClick={() => { setOpen(false); props.onCollapse?.() }}>收合</button>
      </div>
      <div className="row">
        <label className="field grow">
          方向
          <select value={focus} onChange={(e) => change(setFocus, e.target.value as Focus | 'auto')}>
            <option value="auto">由系統判斷</option>
            <option value="full">全身</option>
            <option value="upper">上半身</option>
            <option value="lower">下半身</option>
          </select>
        </label>
        <label className="field grow">
          可訓練時間
          <select value={minutes} onChange={(e) => change(setMinutes, Number(e.target.value))}>
            {[30, 45, 60, 75].map((m) => <option key={m} value={m}>{m} 分鐘</option>)}
          </select>
        </label>
      </div>
      <label className="field" style={{ marginTop: 10 }}>
        今天的狀態（選填）
        <select value={condition} onChange={(e) => {
          const value = e.target.value as Condition
          change(setCondition, value)
          localStorage.setItem(CONDITION_KEY, JSON.stringify({ date: today, value }))
        }}>
          <option value="normal">正常</option>
          <option value="tired">比較累、沒睡好或還在痠</option>
        </select>
      </label>

      <p className="rec-reason" role="status">
        <strong>{FOCUS_ZH[rec.focus]}訓練{rec.light && '（減量）'}</strong> · 約 {estimateMinutes(plan)} 分鐘 · {plan.reduce((s, p) => s + p.sets, 0)} 組
        <br />
        {rec.reason}
      </p>
      {extra && <p className="note">今天已經練完一次了，再練前先確認身體狀況。開始後會接在今天的紀錄後面，做過的動作會再加上這裡的組數。</p>}

      <ol className="rec-list">
        {rec.slots.map((slot, i) => {
          const ex = chosen[i]
          const prev = previousRecord(sessions, virtual, ex)
          const reps = repsFor(ex, slot)
          const last = rec.lastUsed.get(ex.id)
          const interval = last ? daysBetween(last, today) : null
          const recent = interval != null && interval <= 1
          const hint = prev ? progressionHint(prev.sets, reps, rec.light, recent) : ''
          // 原有的動作模式／肌群理由只適用於最初選中的動作。
          const why = slot.candidates[0].id === ex.id ? slot.why : ''
          const available = slot.candidates.filter(c => c.id === ex.id || !chosen.some(x => x.id === c.id))
          const next = available[(available.findIndex(c => c.id === ex.id) + 1) % available.length]
          return (
            <li key={i}>
              <div className="row between">
                <div className="grow">
                  <strong>{ex.name}</strong>
                  <span className="rec-target">{slot.sets} 組 × {reps}</span>
                  <div className="sub">{slot.label} · {ex.muscle}</div>
                </div>
                {available.length > 1 && (
                  <button
                    className="btn small"
                    aria-label={`把${ex.name}換成另一個動作`}
                    onClick={() => setChoices(Object.fromEntries(chosen.map((item, j) => [j, j === i ? next.id : item.id])))}
                  >
                    換一個
                  </button>
                )}
              </div>
              {why && <div className="sub">{why}</div>}
              {recent && <div className="rec-repeat">{interval === 0 ? '今天' : '昨天'}練過 · {last!.slice(5)}　{available.length > 1 ? '可換其他動作' : '沒有其他候選動作'}</div>}
              <div className="sub rec-weight">
                {prev
                  ? `${recent && prev.date === last ? '紀錄' : `上次（${prev.date.slice(5)}，${daysBetween(prev.date, today)} 天前）`}${prev.sets.map((s) => oneSet(s, ex.timed)).join('、')}。${hint}`
                  : ex.muscle === '核心' ? '還沒有紀錄，先以姿勢穩定為主。' : '還沒有紀錄，請自行選擇起始重量。'}
              </div>
            </li>
          )
        })}
      </ol>

      {rec.skipped.length > 0 && (
        <p className="note">
          你的動作清單裡沒有「{rec.skipped.join('、')}」的動作，已略過；可到動作庫加入。
        </p>
      )}
      <button className="btn primary block" style={{ marginTop: 12 }} disabled={!plan.length} onClick={start}>
        用這份課表開始訓練
      </button>
      <p className="note">
        推薦只會從你加入過的動作裡挑，依據是重訓與有氧紀錄。疲勞、痠痛或傷病只有你自己知道：比較累就在上面選狀態，身體不對勁就換動作或休息。
      </p>
    </section>
  )
}
