import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { Bar, Icon, NumInput, PageTitle, Seg } from '../components'
import Cardio from './Cardio'
import Library from './Library'
import Recommend from './Recommend'
import MuscleMap from '../MuscleMap'
import { db, type Exercise, type PlanItem, type WorkoutSession } from '../db'
import ExercisePicker from '../ExercisePicker'
import { addDays, formatDate, ymd } from '../nutrition'
import {
  defaultReps, isTimed, oneSet, planFromSession, previousRecord, sameUnit, sessionFor, setError,
  setsByExercise, setsText, templatePlan, TEMPLATES, todayWorkout,
} from '../workout'
import WorkoutPlayer from '../WorkoutPlayer'
import { useBackClose } from '../back'
import { useLocalDay, useSettings } from '../hooks'
import ExerciseTrend from './ExerciseTrend'
import './training.css'

/** @param intent 從首頁接續訓練、展開推薦課表，或直接記錄有氧 */
export default function Training({ intent }: { intent?: string }) {
  const { day: today } = useLocalDay()
  const history = useLiveQuery(() => db.sessions.orderBy('date').reverse().toArray(), [])
  const library = useLiveQuery(() => db.exercises.toArray(), [])
  const sessions = history ?? []
  const exercises = library ?? []
  const settings = useSettings()
  const emap = new Map(exercises.map((e) => [e.id, e]))
  const [openId, setOpenId] = useState<number | null>(null)
  const [entry, setEntry] = useState<'today' | 'custom' | 'backfill'>('today')
  const starting = useRef(false)
  const [startError, setStartError] = useState('')
  const [backfillDate, setBackfillDate] = useState(today)
  const [newPlan, setNewPlan] = useState('')
  const [playId, setPlayId] = useState<number | null>(null)
  const [mode, setMode] = useState<'strength' | 'cardio' | 'library'>(intent === 'cardio' ? 'cardio' : 'strength')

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

  const workout = todayWorkout(sessions, today)
  const weekDays = new Set(sessions.filter((s) => s.date >= monday && s.date <= today && s.sets.length > 0).map((s) => s.date)).size
  const [extra, setExtra] = useState(false)
  // 從首頁按「繼續訓練」進來：等紀錄讀到後打開訓練模式，只做一次
  const resumed = useRef(intent !== 'continue')
  const activeId = workout.status === 'active' ? workout.session!.id : null
  useEffect(() => {
    if (resumed.current || activeId == null) return
    resumed.current = true
    setPlayId(activeId)
  }, [activeId])
  const begin = (id: number) => {
    setExtra(false)
    setEntry('today')
    setOpenId(null)
    setPlayId(id)
  }

  // 近期訓練一天一張卡：只展開最近一天，其餘收合成一行，點標題展開或收合
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  // 一組都沒做的紀錄不顯示（正在編輯或訓練中的那一筆除外）
  const isEmpty = (s: WorkoutSession) => s.sets.length === 0 && !s.note
  const visible = sessions.filter((s) => !isEmpty(s) || s.id === openId || s.id === playId)
  const days: [string, WorkoutSession[]][] = []
  for (const s of visible) {
    const last = days[days.length - 1]
    if (last && last[0] === s.date) last[1].push(s)
    else days.push([s.date, [s]])
  }
  const lines = ({ sets, date }: WorkoutSession) =>
    sets.length ? (
      <div className="session-lines">
        {setsByExercise(sets).map(([id, list]) => {
          const exercise = emap.get(id)
          return exercise && date <= today
            ? <ExerciseTrend key={id} exercise={exercise} sets={list} date={date} today={today} sessions={sessions} />
            : <span key={id}><b>{exercise?.name ?? '未命名動作'}</b><span className="num">{setsText(list, exercise?.timed)}</span></span>
        })}
      </div>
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
  // 只在進入訓練頁時清理之前留下的空白紀錄。補登新增的空白列可能早於
  // setOpenId 出現在即時查詢，如果每次資料變更都清理，就會刪掉正在開啟的補登。
  useEffect(() => {
    void db.sessions.where('date').below(ymd(new Date()))
      .filter((s) => !s.sets.length && !s.note).delete()
  }, [])

  // 推薦、自訂與補登共用一個寫入入口，避免連按時重複建立課表。
  const badDate = !backfillDate || backfillDate > today
  async function launch(plan: PlanItem[], title?: string, backfill = false) {
    if (starting.current || (backfill && badDate)) return
    if (ymd(new Date()) !== today) return setStartError('已跨日，請確認訓練日期後再試。')
    starting.current = true
    setStartError('')
    try {
      const id = await sessionFor(backfill ? backfillDate : today, plan, title, backfill)
      if (backfill) setOpenId(id)
      else begin(id)
    } catch {
      setStartError('無法開啟訓練，請再試一次。')
    } finally {
      starting.current = false
    }
  }

  function startCustom() {
    const template = TEMPLATES.find((t) => t.key === newPlan)
    const plan = newPlan === 'copy' && lastWithSets ? planFromSession(lastWithSets)
      : template ? templatePlan(template.key, exercises) : []
    return launch(plan, newPlan === 'copy' ? lastWithSets?.title : template?.title)
  }

  const active = workout.status === 'active'
  const done = workout.status === 'done'
  const title = active ? '訓練進行中' : done ? '✓ 今天的訓練完成了' : '今天的訓練'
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
      {mode === 'cardio' ? <Cardio key={today} today={today} sessions={sessions} exercises={exercises} /> : mode === 'library' ? <Library exercises={exercises} sessions={sessions} /> : <>

      {history && library && <section className="card workout-today" aria-labelledby="workout-today">
        <h2 id="workout-today">{entry === 'today' ? title : entry === 'custom' ? '自訂今天的課表' : '補登重訓'}</h2>
        <Seg
          value={entry}
          onChange={v => { setEntry(v); setStartError('') }}
          options={[
            { value: 'today', label: active ? '目前進度' : done ? '今日成果' : '推薦課表' },
            { value: 'custom', label: '自訂訓練' },
            { value: 'backfill', label: '補登訓練' },
          ]}
        />
        {/* 切換到自訂或補登時保留已調整的推薦動作，跨日才重排。 */}
        <div hidden={entry !== 'today'}>
          {active && workout.session && <>
            <p>{workout.session.title && `${workout.session.title} · `}已完成 {workout.done} / {workout.total} 組</p>
            <Bar value={workout.done} max={workout.total} />
            <button className="btn primary block" onClick={() => begin(workout.session!.id)}>繼續訓練</button>
            <button className="btn block" onClick={() => db.sessions.update(workout.session!.id, { finished: true })}>就練到這裡</button>
          </>}
          {done && workout.session && <>
            <p>
              {workout.session.title && `${workout.session.title} · `}{workout.exercises} 個動作、{workout.sets} 組
              <br />近 7 天肌力 {weekDays} / {settings.weeklyWorkoutGoal} 天
            </p>
            <div className="row">
              {workout.done < workout.total && (
                <button className="btn grow" onClick={async () => {
                  const id = workout.session!.id
                  await db.sessions.update(id, { finished: undefined })
                  begin(id)
                }}>
                  練完剩下 {workout.total - workout.done} 組
                </button>
              )}
              <button className="btn grow" aria-expanded={extra} onClick={() => setExtra(!extra)}>
                {extra ? '取消追加' : '追加訓練'}
              </button>
            </div>
          </>}
          {(!workout.session || (done && extra)) && (
            <Recommend
              key={today + workout.status}
              exercises={exercises}
              sessions={sessions}
              today={today}
              defaultOpen={intent === 'recommend'}
              extra={done}
              onStart={launch}
            />
          )}
        </div>
        {entry === 'custom' && <>
          <label className="field">
            課表
            <select value={newPlan} onChange={(e) => setNewPlan(e.target.value)}>
              <option value="">空白（邊做邊加動作）</option>
              {TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.title}（{t.items.length} 個動作）</option>)}
              {lastWithSets && <option value="copy">複製上次訓練（{lastWithSets.date.slice(5)}）</option>}
            </select>
          </label>
          <p className="note">{workout.session ? '會接著今天的紀錄，保留已做的組數。' : '逐組記錄，附組間計時。'}</p>
          <button className="btn primary block" onClick={startCustom}>{workout.session ? '接續今天的訓練' : '開始訓練'}</button>
        </>}
        {entry === 'backfill' && <>
          <label className="field">
            訓練日期
            <input type="date" value={backfillDate} max={today} onChange={(e) => setBackfillDate(e.target.value)} />
          </label>
          {badDate ? <p className="note" role="alert">訓練日期請選今天或更早。</p>
            : <p className="note">一次補上多組。已有紀錄的日期會接著編輯。</p>}
          <button className="btn primary block" disabled={badDate} onClick={() => launch([], undefined, true)}>補登這天的訓練</button>
        </>}
        {startError && <p role="alert">{startError}</p>}
      </section>}

      <details className="card"><summary>近 7 天肌群分布 · {totalSets} 組</summary><MuscleMap weekly={weekly} /></details>
      <h2>近期訓練</h2>
      {!visible.length && <p className="muted">完成第一組後，就能在這裡回顧訓練。</p>}
      {playing && <WorkoutPlayer session={playing} sessions={sessions} exercises={exercises} onClose={() => { setPlayId(null); discardIfEmpty(playing.id) }} />}

      {days.map(([date, list], i) => {
        const editing = list.find((s) => s.id === openId)
        if (editing) {
          return (
            <SessionEditor
              key={editing.id} session={editing} sessions={sessions} exercises={exercises} emap={emap}
              onClose={() => { setOpenId(null); discardIfEmpty(editing.id) }} onPlay={() => setPlayId(editing.id)}
            />
          )
        }
        const sets = list.flatMap((s) => s.sets)
        const open = toggled[date] ?? i === 0
        const title = list.length === 1 ? list[0].title : undefined
        return (
          <section key={date} className="card day-card">
            <button type="button" className="day-head" aria-expanded={open} onClick={() => setToggled({ ...toggled, [date]: !open })}>
              <span className="grow">
                <strong>{formatDate(date)}</strong>
                <span className="muted">{setsByExercise(sets).length} 個動作{title && ` · ${title}`}</span>
              </span>
              <span className="pill">{sets.length} 組</span>
              <span className="day-chev" aria-hidden="true">{open ? '▴' : '▾'}</span>
            </button>
            {open && list.map((s, k) => (
              <div key={s.id} className="day-body">
                {list.length > 1 && <div className="muted day-sub">第 {list.length - k} 筆{s.title && ` · ${s.title}`}</div>}
                {lines(s)}
                {s.note && <div className="muted session-note">備註：{s.note}</div>}
                <button type="button" className="btn small" onClick={() => setOpenId(s.id)}>編輯這次訓練</button>
              </div>
            ))}
            {open && list.length > 1 && <p className="note">這天存了 {list.length} 筆紀錄。到「設定」頁可以把同一天的紀錄合併成一筆。</p>}
          </section>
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
  useBackClose(true, onClose)
  const editor = useRef<HTMLElement>(null)
  useEffect(() => { editor.current?.scrollIntoView({ block: 'start', behavior: 'instant' }) }, [])
  // 預設接著上一組的動作；還沒有任何一組時先選動作
  const [exerciseId, setExerciseId] = useState(() => session.sets[session.sets.length - 1]?.exerciseId ?? 0)
  const [picking, setPicking] = useState(false)
  useBackClose(picking, () => setPicking(false))
  /** 這個動作最近一次記的那一組（含這次訓練裡已經加的），用來預填重量與次數，免得忘了改而記成 0 kg */
  const lastSetOf = (id: number) => {
    const ex = emap.get(id)
    if (!ex) return
    const here = [...session.sets].reverse().find((x) => x.exerciseId === id && sameUnit(x, ex))
    return here ?? previousRecord(sessions, session, ex)?.sets.at(-1)
  }
  const [weight, setWeight] = useState(() => lastSetOf(session.sets[session.sets.length - 1]?.exerciseId ?? 0)?.weight ?? 0)
  const [reps, setReps] = useState(() => lastSetOf(session.sets[session.sets.length - 1]?.exerciseId ?? 0)?.reps ?? 10)
  const [count, setCount] = useState(3)
  const [rir, setRir] = useState('')
  const [setFeedback, setSetFeedback] = useState('')

  const exercise = exercises.find((item) => item.id === exerciseId)
  // 計時動作：每組記秒數、不記重量
  const timed = isTimed(exercise)
  const setSets = (sets: WorkoutSession['sets']) => db.sessions.update(session.id, { sets })
  // 新加入的動作可能稍後才載入，依計量單位帶入相符的預設值。
  useEffect(() => {
    if (timed && exercise && !lastSetOf(exercise.id)) { setWeight(0); setReps(defaultReps(exercise)) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercise?.id, timed])

  // 同一動作的上一次紀錄（不含本次）
  const prev = exercise ? previousRecord(sessions, session, exercise) : null
  const prevSets = prev?.sets ?? []
  const rirs = prevSets.map((x) => x.rir).filter((x): x is number => x != null)
  let hint = ''
  if (!timed && rirs.length === prevSets.length && rirs.length > 0) {
    const min = Math.min(...rirs)
    hint = min >= 3 ? '上次每組都還有 3 下以上餘力，可考慮小幅加重。' : min <= 0 ? '上次已做到力竭，建議維持或降低重量。' : '上次強度適中，建議維持重量。'
  }

  const r = rir === '' || timed ? undefined : Number(rir)
  const error = session.date > ymd(new Date()) ? '訓練日期不可晚於今天。'
    : !Number.isInteger(count) || count < 1 || count > 10 ? '組數請填 1 到 10 的整數。'
    : setError(weight, reps, timed, r)

  /** 一次加入多組相同的重量與次數（補登時通常記得的是「40 公斤、12 下、3 組」） */
  async function addSets() {
    if (!exercise || error) return
    const added = Array.from({ length: count }, () => ({ exerciseId: exercise.id, weight: timed ? 0 : weight, reps, timed, rir: r }))
    await setSets([...session.sets, ...added])
    const totalNow = session.sets.filter((s) => s.exerciseId === exercise.id).length + count
    setSetFeedback(`${exercise.name}已加入 ${count} 組，這次共 ${totalNow} 組。`)
  }

  async function remove() {
    if (!confirm('確定刪除這次訓練紀錄？')) return
    await db.sessions.delete(session.id)
    onClose()
  }

  return (
    <section ref={editor} className="card" style={{ borderColor: 'var(--accent)' }}>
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
              {oneSet(x, emap.get(x.exerciseId)?.timed)}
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
            const picked = emap.get(id)
            setWeight(isTimed(picked) ? 0 : last?.weight ?? 0)
            setReps(last?.reps ?? (picked ? defaultReps(picked) : 10))
            setRir('')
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
          上次（{prev!.date.slice(5)}）：{prevSets.map((x) => oneSet(x, timed)).join('、')}。{hint}
        </p>
      )}
      <div className="grid2">
        {!timed && (
          <label className="field">
            重量 kg
            <NumInput value={weight} step={0.5} onChange={setWeight} />
          </label>
        )}
        <label className="field">
          {timed ? '每組撐住秒數' : '每組次數'}
          <NumInput value={reps} onChange={setReps} />
        </label>
        <label className="field">
          組數
          <NumInput value={count} min={1} onChange={setCount} />
        </label>
        {!timed && (
          <label className="field">
            RIR（選填）
            <input type="number" inputMode="numeric" min={0} max={10} value={rir} onChange={(e) => setRir(e.target.value)} />
          </label>
        )}
      </div>
      {weight === 0 && !timed && <p className="note">重量是 0 kg。徒手動作可以直接加入，其他動作請先填重量。</p>}
      {error && <p className="note" role="alert">{error}</p>}
      <button className="btn primary block" style={{ marginTop: 12 }} disabled={!!error} onClick={addSets}>
        加入 {count} 組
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
