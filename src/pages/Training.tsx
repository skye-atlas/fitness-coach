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

export default function Training() {
  const today = ymd(new Date())
  const sessions = useLiveQuery(() => db.sessions.orderBy('date').reverse().toArray(), []) ?? []
  const exercises = useLiveQuery(() => db.exercises.toArray(), []) ?? []
  const emap = new Map(exercises.map((e) => [e.id, e]))
  const [openId, setOpenId] = useState<number | null>(null)
  // 兩個入口：在健身房逐組記（開始訓練），或事後補填（補登訓練）。存下來的是同一種紀錄
  const [entry, setEntry] = useState<'start' | 'backfill'>('start')
  const [backfillDate, setBackfillDate] = useState(today)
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

  /** 開始訓練：固定記在今天，直接進訓練模式（空白課表會先請你加入第一個動作） */
  async function start() {
    const template = TEMPLATES.find((t) => t.key === newPlan)
    const plan =
      newPlan === 'copy' && lastWithSets ? planFromSession(lastWithSets) : template ? templatePlan(template.key, exercises) : []
    const title = newPlan === 'copy' ? lastWithSets?.title : template?.title
    const id = await db.sessions.add({ date: today, sets: [], ...(plan.length ? { plan } : {}), ...(title ? { title } : {}) })
    setOpenId(id)
    setPlayId(id)
  }

  /** 補登訓練：選日期，進一般的編輯表單，沒有計時 */
  async function backfill() {
    const id = await db.sessions.add({ date: backfillDate, sets: [] })
    setOpenId(id)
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
      {mode === 'cardio' ? <Cardio sessions={sessions} exercises={exercises} /> : mode === 'library' ? <Library exercises={exercises} sessions={sessions} /> : <>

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
        <h2>記錄重訓</h2>
        <Seg
          value={entry}
          onChange={setEntry}
          options={[
            { value: 'start', label: '開始訓練' },
            { value: 'backfill', label: '補登訓練' },
          ]}
        />
        {entry === 'start' ? (
          <>
            <p className="muted">現在就在健身房：逐組記錄，有組間計時。記在今天。</p>
            <label className="field">
              課表
              <select value={newPlan} onChange={(e) => setNewPlan(e.target.value)}>
                <option value="">空白（邊做邊加動作）</option>
                {TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.title}（{t.items.length} 個動作）</option>)}
                {lastWithSets && <option value="copy">複製上次訓練（{lastWithSets.date.slice(5)}）</option>}
              </select>
            </label>
            <button className="btn primary block" style={{ marginTop: 12 }} onClick={start}>開始訓練</button>
          </>
        ) : (
          <>
            <p className="muted">事後補填：選日期，一次填入每個動作的重量、次數與組數。</p>
            <label className="field">
              訓練日期
              <input type="date" value={backfillDate} max={today} onChange={(e) => setBackfillDate(e.target.value)} />
            </label>
            <button className="btn primary block" style={{ marginTop: 12 }} disabled={!backfillDate} onClick={backfill}>補登這天的訓練</button>
          </>
        )}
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
              <strong>{formatDate(s.date)}{s.title && ` · ${s.title}`}</strong>
              <div className="muted">
                {[...new Set(s.sets.map((x) => emap.get(x.exerciseId)?.name ?? '？'))].join('、') || '尚未加入動作'}
              </div>
              {s.note && <div className="muted session-note">備註：{s.note}</div>}
            </div>
            <span className="pill">{s.sets.length} 組</span>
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
  const [count, setCount] = useState(3)
  const [rir, setRir] = useState('')
  const [newName, setNewName] = useState('')
  const [newMuscle, setNewMuscle] = useState(MUSCLES[0])
  const [setFeedback, setSetFeedback] = useState('')

  const availableExercises = exercises.filter((item) => !item.archived)
  const exercise = availableExercises.find((item) => item.id === exerciseId) ?? availableExercises[0]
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

  /** 一次加入多組相同的重量與次數（補登時通常記得的是「40 公斤、12 下、3 組」） */
  async function addSets() {
    if (!exercise) return
    const n = Math.max(1, Math.min(10, Math.round(count)))
    const r = rir === '' ? undefined : Number(rir)
    const added = Array.from({ length: n }, () => ({ exerciseId: exercise.id, weight, reps, rir: r }))
    await setSets([...session.sets, ...added])
    const totalNow = session.sets.filter((s) => s.exerciseId === exercise.id).length + n
    setSetFeedback(`${exercise.name}已加入 ${n} 組，這次共 ${totalNow} 組。`)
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
        <strong>{formatDate(session.date)}{session.title && ` · ${session.title}`}</strong>
        <button className="btn small" onClick={onClose}>收合</button>
      </div>
      <button className="btn block" style={{ marginBottom: 10 }} onClick={onPlay}>進入訓練模式（逐組記錄、組間計時）</button>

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

      <h3>加入動作</h3>
      <label className="field" style={{ marginBottom: 8 }}>
        動作
        <select value={exercise?.id ?? 0} onChange={(e) => setExerciseId(Number(e.target.value))}>
          {MUSCLES.map((m) => (
            <optgroup key={m} label={m}>
              {availableExercises.filter((e) => e.muscle === m).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {prevSets.length > 0 && (
        <p className="muted">
          上次（{prev!.date.slice(5)}）：{prevSets.map((x) => `${x.weight}kg×${x.reps}`).join('、')}。{hint}
        </p>
      )}
      <div className="grid2">
        <label className="field">
          重量 kg
          <NumInput value={weight} step={0.5} onChange={setWeight} />
        </label>
        <label className="field">
          每組次數
          <NumInput value={reps} onChange={setReps} />
        </label>
        <label className="field">
          組數
          <NumInput value={count} min={1} onChange={setCount} />
        </label>
        <label className="field">
          RIR（選填）
          <input type="number" inputMode="numeric" min={0} max={10} value={rir} onChange={(e) => setRir(e.target.value)} />
        </label>
      </div>
      <button className="btn primary block" style={{ marginTop: 12 }} disabled={!exercise} onClick={addSets}>
        加入 {Math.max(1, Math.min(10, Math.round(count)))} 組
      </button>
      {setFeedback && <p key={setFeedback} className="set-feedback" role="status">✓ {setFeedback}</p>}

      {exercise && (
        <label className="field" style={{ marginTop: 12 }}>
          「{exercise.name}」的動作備註（選填）
          <input
            key={exercise.id}
            defaultValue={exercise.cue ?? ''}
            placeholder="例：座椅第 3 格、下放慢一點"
            onBlur={(e) => db.exercises.update(exercise.id, { cue: e.target.value.trim() || undefined })}
          />
        </label>
      )}
      <p className="note">動作備註記在動作上，之後每次在訓練模式做到這個動作都會顯示。</p>

      <label className="field" style={{ marginTop: 12 }}>
        這次訓練的備註（選填）
        <input
          defaultValue={session.note ?? ''}
          placeholder="例：睡不好、右肩有點卡"
          onBlur={(e) => db.sessions.update(session.id, { note: e.target.value.trim() || undefined })}
        />
      </label>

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
