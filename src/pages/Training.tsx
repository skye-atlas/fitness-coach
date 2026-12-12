import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon, NumInput, PageTitle, Seg } from '../components'
import Cardio from './Cardio'
import Library from './Library'
import Recommend from './Recommend'
import MuscleMap from '../MuscleMap'
import { db, MUSCLES, type Exercise, type WorkoutSession } from '../db'
import { addDays, formatDate, weekStart, ymd } from '../nutrition'
import { planFromSession, templatePlan, TEMPLATES } from '../workout'
import WorkoutPlayer from '../WorkoutPlayer'

const KIND_LABEL = { coach: '教練課', self: '自主訓練' } as const

export default function Training() {
  const today = ymd(new Date())
  const sessions = useLiveQuery(() => db.sessions.orderBy('date').reverse().toArray(), []) ?? []
  const exercises = useLiveQuery(() => db.exercises.toArray(), []) ?? []
  const emap = new Map(exercises.map((e) => [e.id, e]))
  const [openId, setOpenId] = useState<number | null>(null)
  const [newDate, setNewDate] = useState(today)
  const [newKind, setNewKind] = useState<'coach' | 'self'>('coach')
  const [newPlan, setNewPlan] = useState('')
  const [playId, setPlayId] = useState<number | null>(null)
  const [mode, setMode] = useState<'strength' | 'cardio' | 'library'>('strength')

  // 本週各肌群組數（以動作的主要肌群計）
  const monday = weekStart(today)
  const weekly = new Map<string, number>()
  for (const s of sessions) {
    if (s.date < monday || s.date > addDays(monday, 6)) continue
    for (const set of s.sets) {
      const m = emap.get(set.exerciseId)?.muscle
      if (m) weekly.set(m, (weekly.get(m) ?? 0) + 1)
    }
  }
  const totalSets = [...weekly.values()].reduce((sum, count) => sum + count, 0)

  const lastWithSets = sessions.find((s) => s.sets.length > 0)
  const playing = sessions.find((s) => s.id === playId)

  async function create() {
    const template = TEMPLATES.find((t) => t.key === newPlan)
    const plan =
      newPlan === 'copy' && lastWithSets ? planFromSession(lastWithSets) : template ? templatePlan(template.key, exercises) : []
    const title = newPlan === 'copy' ? lastWithSets?.title : template?.title
    const id = await db.sessions.add({ date: newDate, kind: newKind, sets: [], ...(plan.length ? { plan, title } : {}) })
    setOpenId(id)
    if (plan.length) setPlayId(id)
  }

  return (
    <>
      <PageTitle icon="training" title="訓練" />
      <Seg
        value={mode}
        onChange={setMode}
        options={[
          { value: 'strength', label: '重訓' },
          { value: 'cardio', label: '有氧' },
          { value: 'library', label: '動作庫' },
        ]}
      />
      {mode === 'cardio' ? <Cardio sessions={sessions} exercises={exercises} /> : mode === 'library' ? <Library exercises={exercises} /> : <>

      <Recommend
        exercises={exercises}
        sessions={sessions}
        today={today}
        onStart={(id) => {
          setOpenId(id)
          setPlayId(id)
        }}
      />

      <section className="card">
        <h2>選擇課表或補登重訓</h2>
        <div className="row">
          <label className="field grow">
            日期
            <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
          </label>
          <label className="field grow">
            類型
            <select value={newKind} onChange={(e) => setNewKind(e.target.value as 'coach' | 'self')}>
              <option value="coach">教練課</option>
              <option value="self">自主訓練</option>
            </select>
          </label>
        </div>
        <label className="field" style={{ marginTop: 10 }}>
          課表
          <select value={newPlan} onChange={(e) => setNewPlan(e.target.value)}>
            <option value="">空白（邊做邊記，適合教練課）</option>
            {TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.title}（{t.items.length} 個動作）</option>)}
            {lastWithSets && <option value="copy">複製上次訓練（{lastWithSets.date.slice(5)}）</option>}
          </select>
        </label>
        <button className="btn primary block" style={{ marginTop: 12 }} disabled={!newDate} onClick={create}>
          {newPlan ? '開始訓練' : '補登訓練組數'}
        </button>
      </section>

      <details className="card"><summary>本週肌群分布 · {totalSets} 組</summary><MuscleMap weekly={weekly} /></details>
      <h2>近期訓練</h2>
      {!sessions.length && <p className="muted">完成第一組後，就能在這裡回顧訓練。</p>}
      {playing && <WorkoutPlayer session={playing} sessions={sessions} exercises={exercises} onClose={() => setPlayId(null)} />}

      {sessions.map((s) =>
        s.id === openId ? (
          <SessionEditor key={s.id} session={s} sessions={sessions} exercises={exercises} emap={emap} onClose={() => setOpenId(null)} onPlay={() => setPlayId(s.id)} />
        ) : (
          <button key={s.id} className="card row between" style={{ width: '100%', textAlign: 'left' }} onClick={() => setOpenId(s.id)}>
            <div className="grow">
              <strong>{formatDate(s.date)}</strong>
              <div className="muted">
                {[...new Set(s.sets.map((x) => emap.get(x.exerciseId)?.name ?? '？'))].join('、') || '尚未加入動作'}
              </div>
            </div>
            <span className="pill">{KIND_LABEL[s.kind]} · {s.sets.length} 組</span>
          </button>
        ),
      )}
      </>}
    </>
  )
}

function SessionEditor(props: {
  session: WorkoutSession
  sessions: WorkoutSession[]
  exercises: Exercise[]
  emap: Map<number, Exercise>
  onClose: () => void
  onPlay: () => void
}) {
  const { session, sessions, exercises, emap, onClose, onPlay } = props
  const [exerciseId, setExerciseId] = useState(0)
  const [weight, setWeight] = useState(0)
  const [reps, setReps] = useState(10)
  const [rir, setRir] = useState('')
  const [newName, setNewName] = useState('')
  const [newMuscle, setNewMuscle] = useState(MUSCLES[0])
  const [setFeedback, setSetFeedback] = useState('')

  const exercise = emap.get(exerciseId) ?? exercises[0]
  const setSets = (sets: WorkoutSession['sets']) => db.sessions.update(session.id, { sets })

  // 同一動作的上一次紀錄（不含本次）
  const prev = exercise
    ? sessions.find((s) => s.id !== session.id && s.date <= session.date && s.sets.some((x) => x.exerciseId === exercise.id))
    : undefined
  const prevSets = prev?.sets.filter((x) => x.exerciseId === exercise!.id) ?? []
  const rirs = prevSets.map((x) => x.rir).filter((x): x is number => x != null)
  let hint = ''
  if (rirs.length === prevSets.length && rirs.length > 0) {
    const min = Math.min(...rirs)
    hint = min >= 3 ? '上次每組都還有 3 下以上餘力，可考慮小幅加重。' : min <= 0 ? '上次已做到力竭，建議維持或降低重量。' : '上次強度適中，建議維持重量。'
  }

  async function addSet() {
    if (!exercise) return
    const r = rir === '' ? undefined : Number(rir)
    await setSets([...session.sets, { exerciseId: exercise.id, weight, reps, rir: r }])
    setSetFeedback(`${exercise.name}已加入第 ${session.sets.filter((s) => s.exerciseId === exercise.id).length + 1} 組。`)
  }

  async function addExercise() {
    if (!newName.trim()) return
    const id = await db.exercises.add({ name: newName.trim(), muscle: newMuscle })
    setExerciseId(id)
    setNewName('')
  }

  async function remove() {
    if (!confirm('確定刪除這次訓練紀錄？')) return
    await db.sessions.delete(session.id)
    onClose()
  }

  return (
    <section className="card" style={{ borderColor: 'var(--accent)' }}>
      <div className="row between" style={{ marginBottom: 8 }}>
        <strong>{formatDate(session.date)} · {KIND_LABEL[session.kind]}</strong>
        <button className="btn small" onClick={onClose}>收合</button>
      </div>
      <button className="btn primary block" style={{ marginBottom: 10 }} onClick={onPlay}>進入訓練模式（大按鈕、組間計時）</button>

      <ul className="list">
        {session.sets.map((x, i) => (
          <li key={i}>
            <span className="grow">{emap.get(x.exerciseId)?.name ?? '？'}</span>
            <span className="num">
              {x.weight} kg × {x.reps}
              {x.rir != null && <span className="muted">（RIR {x.rir}）</span>}
            </span>
            <button className="icon-btn" aria-label="刪除這一組" onClick={() => setSets(session.sets.filter((_, j) => j !== i))}><Icon name="trash" size={20} /></button>
          </li>
        ))}
        {!session.sets.length && <li className="muted">尚未加入任何一組。</li>}
      </ul>

      <h3>加入一組</h3>
      <label className="field" style={{ marginBottom: 8 }}>
        動作
        <select value={exercise?.id ?? 0} onChange={(e) => setExerciseId(Number(e.target.value))}>
          {MUSCLES.map((m) => (
            <optgroup key={m} label={m}>
              {exercises.filter((e) => e.muscle === m).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {prevSets.length > 0 && (
        <p className="muted">
          上次（{prev!.date.slice(5)}）：{prevSets.map((x) => `${x.weight}kg×${x.reps}`).join('、')}。{hint}
        </p>
      )}
      <div className="grid3">
        <label className="field">
          重量 kg
          <NumInput value={weight} step={0.5} onChange={setWeight} />
        </label>
        <label className="field">
          次數
          <NumInput value={reps} onChange={setReps} />
        </label>
        <label className="field">
          RIR（選填）
          <input type="number" inputMode="numeric" min={0} max={10} value={rir} onChange={(e) => setRir(e.target.value)} />
        </label>
      </div>
      <button className="btn primary block" style={{ marginTop: 12 }} disabled={!exercise} onClick={addSet}>加入這一組</button>
      {setFeedback && <p key={setFeedback} className="set-feedback" role="status">✓ {setFeedback}</p>}

      <h3>找不到動作？新增一個</h3>
      <div className="row">
        <input className="grow" placeholder="動作名稱" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <select style={{ width: 110 }} aria-label="主要肌群" value={newMuscle} onChange={(e) => setNewMuscle(e.target.value)}>
          {MUSCLES.map((m) => <option key={m}>{m}</option>)}
        </select>
        <button className="btn" disabled={!newName.trim()} onClick={addExercise}>新增</button>
      </div>

      <div style={{ marginTop: 14, textAlign: 'right' }}>
        <button className="btn small danger" onClick={remove}>刪除這次訓練</button>
      </div>
    </section>
  )
}
