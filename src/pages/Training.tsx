import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Icon, NumInput, PageTitle, Seg } from '../components'
import Cardio from './Cardio'
import Library from './Library'
import Recommend from './Recommend'
import MuscleMap from '../MuscleMap'
import { db, type Exercise, type WorkoutSession } from '../db'
import ExercisePicker from '../ExercisePicker'
import { addDays, formatDate, ymd } from '../nutrition'
import { planFromSession, setsByExercise, setsText, templatePlan, TEMPLATES } from '../workout'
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

  // 最近 7 天各肌群組數（以動作的主要肌群計）
  const monday = addDays(today, -6)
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

  // 近期訓練按日期合併：同一天的多筆紀錄收在同一張日期卡底下（資料仍是各自一筆）
  const [openDate, setOpenDate] = useState<string | null>(null)
  // 一組都沒做的紀錄不顯示（正在編輯或訓練中的那一筆除外）
  const isEmpty = (s: WorkoutSession) => s.sets.length === 0 && !s.note
  const visible = sessions.filter((s) => !isEmpty(s) || s.id === openId || s.id === playId)
  const days: [string, WorkoutSession[]][] = []
  for (const s of visible) {
    const last = days[days.length - 1]
    if (last && last[0] === s.date) last[1].push(s)
    else days.push([s.date, [s]])
  }
  /** 卡片內容：每個動作一行，名稱加上重量 × 次數 × 組數 */
  const lines = (sets: WorkoutSession['sets']) =>
    sets.length ? (
      <span className="session-lines">
        {setsByExercise(sets).map(([id, list]) => (
          <span key={id}><b>{emap.get(id)?.name ?? '？'}</b><span className="num">{setsText(list)}</span></span>
        ))}
      </span>
    ) : (
      <span className="muted">尚未加入動作</span>
    )

  /** 關閉編輯或結束訓練時，一組都沒做的紀錄直接不留 */
  async function discardIfEmpty(id: number) {
    const s = await db.sessions.get(id)
    if (s && isEmpty(s)) {
      await db.sessions.delete(id)
      setOpenId((cur) => (cur === id ? null : cur))
    }
  }
  // 之前留下來的空白紀錄（例如開始訓練後直接關掉 App）：過了當天就清掉
  const staleEmpty = sessions.filter((s) => isEmpty(s) && s.date < today && s.id !== openId && s.id !== playId).map((s) => s.id).join(',')
  useEffect(() => {
    if (staleEmpty) db.sessions.bulkDelete(staleEmpty.split(',').map(Number))
  }, [staleEmpty])
  const sessionCard = (s: WorkoutSession, label: string) =>
    s.id === openId ? (
      <SessionEditor key={s.id} session={s} sessions={sessions} exercises={exercises} emap={emap} onClose={() => { setOpenId(null); discardIfEmpty(s.id) }} onPlay={() => setPlayId(s.id)} />
    ) : (
      <button key={s.id} className="card row between" style={{ width: '100%', textAlign: 'left' }} onClick={() => setOpenId(s.id)}>
        <div className="grow">
          <strong>{label}{s.title && ` · ${s.title}`}</strong>
          {lines(s.sets)}
          {s.note && <div className="muted session-note">備註：{s.note}</div>}
        </div>
        <span className="pill">{s.sets.length} 組</span>
      </button>
    )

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

      <details className="card"><summary>近 7 天肌群分布 · {totalSets} 組</summary><MuscleMap weekly={weekly} /></details>
      <h2>近期訓練</h2>
      {!visible.length && <p className="muted">完成第一組後，就能在這裡回顧訓練。</p>}
      {playing && <WorkoutPlayer session={playing} sessions={sessions} exercises={exercises} onClose={() => { setPlayId(null); discardIfEmpty(playing.id) }} />}

      {days.map(([date, list]) => {
        // 一天只有一筆（絕大多數情況）：直接是一張卡，點一下就編輯
        if (list.length === 1) return sessionCard(list[0], formatDate(date))
        // 同一天有多筆：合成一張日期卡，展開後再個別編輯
        const expanded = openDate === date || list.some((s) => s.id === openId)
        const totalSetsOfDay = list.reduce((sum, s) => sum + s.sets.length, 0)
        if (!expanded) {
          return (
            <button key={date} className="card row between" style={{ width: '100%', textAlign: 'left' }} onClick={() => setOpenDate(date)}>
              <div className="grow">
                <strong>{formatDate(date)} · {list.length} 筆紀錄</strong>
                {lines(list.flatMap((s) => s.sets))}
              </div>
              <span className="pill">{totalSetsOfDay} 組</span>
            </button>
          )
        }
        return (
          <div key={date} className="day-group">
            <div className="row between day-group-head">
              <strong>{formatDate(date)} · {list.length} 筆紀錄 · {totalSetsOfDay} 組</strong>
              <button className="btn small" onClick={() => { setOpenDate(null); setOpenId(null) }}>收合</button>
            </div>
            {list.map((s, i) => sessionCard(s, `第 ${list.length - i} 筆`))}
          </div>
        )
      })}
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
  // 預設接著上一組的動作；還沒有任何一組時先選動作
  const [exerciseId, setExerciseId] = useState(() => session.sets[session.sets.length - 1]?.exerciseId ?? 0)
  const [picking, setPicking] = useState(false)
  /** 這個動作最近一次記的那一組（含這次訓練裡已經加的），用來預填重量與次數，免得忘了改而記成 0 kg */
  const lastSetOf = (id: number) => {
    const here = [...session.sets].reverse().find((x) => x.exerciseId === id)
    if (here) return here
    const prevSession = sessions.find((s) => s.id !== session.id && s.date <= session.date && s.sets.some((x) => x.exerciseId === id))
    return prevSession ? [...prevSession.sets].reverse().find((x) => x.exerciseId === id) : undefined
  }
  const [weight, setWeight] = useState(() => lastSetOf(session.sets[session.sets.length - 1]?.exerciseId ?? 0)?.weight ?? 0)
  const [reps, setReps] = useState(() => lastSetOf(session.sets[session.sets.length - 1]?.exerciseId ?? 0)?.reps ?? 10)
  const [count, setCount] = useState(3)
  const [rir, setRir] = useState('')
  const [setFeedback, setSetFeedback] = useState('')

  const exercise = exercises.find((item) => item.id === exerciseId)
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
      {picking || !exercise ? (
        <ExercisePicker
          exercises={exercises}
          sessions={sessions}
          usedIds={[...new Set(session.sets.map((x) => x.exerciseId))]}
          onPick={(id) => {
            setExerciseId(id)
            setPicking(false)
            setSetFeedback('')
            const last = lastSetOf(id)
            setWeight(last?.weight ?? 0)
            setReps(last?.reps ?? 10)
          }}
          onCancel={exercise ? () => setPicking(false) : undefined}
        />
      ) : (
      <>
      <div className="row between picked-exercise">
        <span className="grow">
          <strong>{exercise.name}</strong>
          <span className="sub"> · {exercise.muscle}</span>
        </span>
        <button className="btn small" onClick={() => setPicking(true)}>換動作</button>
      </div>
      {exercise.cue && <p className="muted" style={{ marginTop: 6 }}>備註：{exercise.cue}</p>}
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
      {weight === 0 && <p className="note">重量是 0 kg。徒手動作可以直接加入，其他動作請先填重量。</p>}
      <button className="btn primary block" style={{ marginTop: 12 }} onClick={addSets}>
        加入 {Math.max(1, Math.min(10, Math.round(count)))} 組
      </button>
      {setFeedback && <p key={setFeedback} className="set-feedback" role="status">✓ {setFeedback}</p>}

      </>
      )}

      <details className="session-note-box" open={!!session.note}>
        <summary>這次訓練的備註{session.note ? '' : '（選填）'}</summary>
        <input
          defaultValue={session.note ?? ''}
          aria-label="這次訓練的備註"
          placeholder="例：睡不好、右肩有點卡"
          onBlur={(e) => db.sessions.update(session.id, { note: e.target.value.trim() || undefined })}
        />
        <p className="note">記這一次的狀況，日後回頭看表現時可以對照。座椅位置這類每次都用得到的提醒，請寫在動作庫「我的動作」的備註裡。</p>
      </details>

      <div style={{ marginTop: 14, textAlign: 'right' }}>
        <button className="btn small danger" onClick={remove}>刪除這次訓練</button>
      </div>
    </section>
  )
}
