import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { db, type Exercise, type PlanItem, type WorkoutSession } from '../db'
import { addDays, daysBetween } from '../nutrition'
import { estimateMinutes, FOCUS_ZH, recommend, repsFor, toPlan, type Condition, type Focus } from '../recommend'
import { oneSet, previousRecord, progressionHint } from '../workout'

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
  onStart: (plan: PlanItem[], title: string) => void
  /** 一進來就展開，例如從首頁按「排今天的課表」 */
  defaultOpen?: boolean
  /** 今天已經練完，這份是追加的 */
  extra?: boolean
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

  const title = `${FOCUS_ZH[rec.focus]}訓練${rec.light ? '（減量）' : ''}`
  const sets = plan.reduce((n, p) => n + p.sets, 0)
  if (!cardio) return <p className="note" role="status">正在整理訓練紀錄…</p>

  return (
    <div className="training-recommendation">
      {extra && <p className="note">追加的組數會併入今天的紀錄。</p>}
      <div className="plan-overview">
        <div className="row between">
          <strong>{title}</strong>
          <button className="btn small" type="button" aria-expanded={open} aria-controls="plan-adjust"
            onClick={() => setOpen(!open)}>{open ? '收合課表' : '調整課表'}</button>
        </div>
        {!plan.length ? <p role="status">沒有可排入的動作。可到動作庫新增，或改選自訂訓練。</p> : <>
          <div role="status" className="plan-figures">{plan.length} 個動作 · {sets} 組 · 約 {estimateMinutes(plan)} 分鐘</div>
          {!open && <p>{chosen.map(e => e.name).join('、')}</p>}
        </>}
      </div>
      <div id="plan-adjust" hidden={!open}>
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

        <p className="rec-reason">{rec.reason}</p>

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
        <p className="note">課表依近期重訓與有氧紀錄安排。若今天較累，可在上方調整狀態。</p>
      </div>
      <button className="btn primary block" disabled={!plan.length}
        onClick={() => onStart(plan, '推薦課表・' + title)}>
        {extra ? '開始追加課表' : '開始推薦課表'}
      </button>
    </div>
  )
}
