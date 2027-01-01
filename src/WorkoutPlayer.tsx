import { useEffect, useState } from 'react'
import { Icon, NumInput } from './components'
import { db, type Exercise, type PlanItem, type WorkoutSession } from './db'
import ExercisePicker from './ExercisePicker'
import { localImage, remoteImage, SINGLE_FRAME } from './data/exerciseLib'
import {
  combinePlan, defaultReps, isTimed, oneSet, previousRecord, progressionHint, repTarget, sameUnit, setError,
} from './workout'
import { daysBetween, ymd } from './nutrition'
import { useBackClose } from './back'

const REST_SECONDS = 90

/** 動作示範：有素材時輪播起始／結束兩張圖，沒有或載入失敗時顯示替代畫面 */
export function ExercisePreview({ exercise }: { exercise: Pick<Exercise, 'name' | 'nameEn' | 'media'> }) {
  const [frame, setFrame] = useState(0)
  // 0：本機圖片；1：改用來源 repository 的圖片；2：都失敗，顯示替代畫面
  const [stage, setStage] = useState(0)
  const media = exercise.media
  const failed = stage >= 2

  useEffect(() => {
    setStage(0)
    setFrame(0)
    if (!media || SINGLE_FRAME.has(media) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => setFrame((f) => 1 - f), 1400)
    return () => clearInterval(t)
  }, [media])

  if (!media || failed) {
    return (
      <div className="wp-preview wp-preview--empty">
        <Icon name="training" size={56} />
        <span>{exercise.nameEn ?? exercise.name}</span>
        <small>尚無示範圖片</small>
      </div>
    )
  }
  // 靜態動作只有一張圖：不輪播、不能切換
  if (SINGLE_FRAME.has(media)) {
    return (
      <div className="wp-preview">
        <img src={stage === 0 ? localImage(media, 0) : remoteImage(media, 0)} alt={`${exercise.name}的姿勢`} onError={() => setStage(2)} />
      </div>
    )
  }
  return (
    <button type="button" className="wp-preview" onClick={() => setFrame((f) => 1 - f)} aria-label="切換起始與結束姿勢">
      {[0, 1].map((i) => (
        <img
          key={i}
          src={stage === 0 ? localImage(media, i) : remoteImage(media, i)}
          alt={i === frame ? `${exercise.name}${i === 0 ? '起始姿勢' : '結束姿勢'}` : ''}
          style={{ opacity: i === frame ? 1 : 0 }}
          onError={() => setStage((s) => Math.max(s, stage + 1))}
        />
      ))}
      <span className="wp-preview-tag">{frame === 0 ? '起始' : '結束'}</span>
    </button>
  )
}

export default function WorkoutPlayer(props: {
  session: WorkoutSession
  sessions: WorkoutSession[]
  exercises: Exercise[]
  onClose: () => void
}) {
  const { session, sessions, exercises, onClose } = props
  useBackClose(true, onClose)
  const plan = combinePlan(session.plan ?? [])
  const [idx, setIdx] = useState(() => {
    // 從第一個還沒做完的動作開始
    const i = plan.findIndex((p) => session.sets.filter((s) => s.exerciseId === p.exerciseId).length < p.sets)
    return i < 0 ? Math.max(0, plan.length - 1) : i
  })
  const [weight, setWeight] = useState(0)
  const [reps, setReps] = useState(10)
  const [rir, setRir] = useState<number | null>(null)
  const [restEnd, setRestEnd] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [adding, setAdding] = useState(plan.length === 0)
  const [addId, setAddId] = useState(0)
  const [addSets, setAddSets] = useState(3)
  const [swapping, setSwapping] = useState(false)
  const [showDemo, setShowDemo] = useState(false)
  // 動作備註的編輯：null 表示沒在編輯，字串是輸入中的內容
  const [cueDraft, setCueDraft] = useState<string | null>(null)
  // 有課表才把「＋動作」當成播放器上方的一層，返回時留住輸入的值。
  const closePicker = () => { setAdding(false); setAddId(0) }
  useBackClose(adding && plan.length > 0, closePicker)

  const item: PlanItem | undefined = plan[idx]
  const exercise = item ? exercises.find((e) => e.id === item.exerciseId) : undefined
  // 計時動作：每組記秒數、不記重量
  const timed = isTimed(exercise)
  const goal = exercise && item ? repTarget(exercise, item.reps) : ''
  const done = item ? session.sets.filter((s) => s.exerciseId === item.exerciseId) : []
  const prev = exercise ? previousRecord(sessions, session, exercise) : null
  const resting = restEnd > now
  const restLeft = Math.max(0, Math.ceil((restEnd - now) / 1000))
  const isLast = idx >= plan.length - 1
  const target = item ? Math.max(item.sets, done.length) : 0
  const exerciseDone = !!item && done.length >= item.sets

  // 訓練時鎖住背景捲動
  useEffect(() => {
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = old }
  }, [])

  // 訓練中讓手機螢幕保持亮著（不支援的瀏覽器會略過）；切回 App 時重新取得
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    let closed = false
    const acquire = () => {
      if (closed || document.visibilityState !== 'visible') return
      navigator.wakeLock?.request('screen').then((l) => {
        if (closed) l.release().catch(() => {})
        else lock = l
      }, () => {})
    }
    acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      closed = true
      document.removeEventListener('visibilitychange', acquire)
      lock?.release().catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (!resting) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [resting])

  // 切換動作時帶入重量與次數：本次最後一組 → 上次紀錄 → 預設
  useEffect(() => {
    if (!exercise) return
    const last = [...done].reverse().find(s => sameUnit(s, exercise)) ?? prev?.sets[0]
    setWeight(timed ? 0 : last?.weight ?? 0)
    setReps(last?.reps ?? defaultReps(exercise))
    setRir(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercise?.id, timed])

  const error = session.date > ymd(new Date()) ? '訓練日期不可晚於今天。' : setError(weight, reps, timed, rir ?? undefined)
  async function completeSet() {
    if (!item || error) return
    await db.sessions.update(session.id, {
      sets: [...session.sets, { exerciseId: item.exerciseId, weight: timed ? 0 : weight, reps, timed, rir: timed ? undefined : rir ?? undefined }],
    })
    setRir(null)
    const finishedAll = isLast && done.length + 1 >= item.sets
    if (!finishedAll) {
      setNow(Date.now())
      setRestEnd(Date.now() + REST_SECONDS * 1000)
    }
  }

  async function undoSet() {
    if (!item || !done.length) return
    const at = session.sets.map((s) => s.exerciseId).lastIndexOf(item.exerciseId)
    await db.sessions.update(session.id, { sets: session.sets.filter((_, i) => i !== at) })
    setRestEnd(0)
  }

  // 備註記在動作上，之後每次做到這個動作都會顯示
  async function saveCue() {
    if (!exercise || cueDraft == null) return
    await db.exercises.update(exercise.id, { cue: cueDraft.trim() || undefined })
    setCueDraft(null)
  }

  function go(next: number) {
    setCueDraft(null)
    setRestEnd(0)
    setSwapping(false)
    setIdx(next)
  }

  // 替換動作：同肌群、且不在這次課表裡的動作；只在這個動作還沒開始記錄時提供
  const availableExercises = exercises.filter((e) => !e.archived)
  const selectedExercise = exercises.find((e) => e.id === addId)
  const selectedPlan = plan.find(p => p.exerciseId === addId)
  const alternatives = exercise
    ? availableExercises.filter((e) => e.muscle === exercise.muscle && !plan.some((p) => p.exerciseId === e.id))
    : []

  async function swapTo(next: Exercise) {
    await db.sessions.update(session.id, { plan: plan.map((p, i) => (i === idx ? { ...p, exerciseId: next.id, reps: repTarget(next, p.reps) } : p)) })
    setSwapping(false)
  }

  async function addToPlan() {
    if (!selectedExercise) return
    const id = selectedExercise.id
    const next = combinePlan([...plan, {
      exerciseId: id, sets: addSets, reps: repTarget(selectedExercise, '10–12'), light: selectedPlan?.light ?? item?.light,
    }])
    // 加了新動作就是還要繼續練，不再算已完成
    await db.sessions.update(session.id, { plan: next, finished: undefined })
    closePicker()
    go(next.findIndex(p => p.exerciseId === id))
  }

  /** 完成訓練：課表沒做完也算數，之後不再提醒續練 */
  async function finish() {
    if (session.sets.length) await db.sessions.update(session.id, { finished: true })
    onClose()
  }

  const light = item?.light ?? session.title?.endsWith('（減量）')
  const hint = item && prev && !timed ? progressionHint(prev.sets, goal, light, daysBetween(prev.date, session.date) <= 1) : ''

  return (
    <div className="wp" role="dialog" aria-modal="true" aria-label="訓練模式">
      <div className="wp-inner">
        <header className="wp-top">
          <button className="wp-ghost" onClick={onClose} aria-label="先離開，之後可以繼續">離開</button>
          <div className="wp-progress">
            <small>{session.title ?? '訓練'}</small>
            <strong>{plan.length ? `動作 ${idx + 1} / ${plan.length}` : '尚未加入動作'}</strong>
          </div>
          <button className="wp-ghost" onClick={adding ? (plan.length ? closePicker : onClose) : () => setAdding(true)}>{adding ? '取消' : '＋ 動作'}</button>
        </header>

        {adding && (
          <section className="wp-panel">
            {!selectedExercise ? (
              <ExercisePicker exercises={exercises} sessions={sessions} usedIds={plan.map((p) => p.exerciseId)} onPick={setAddId} />
            ) : (
            <>
            <div className="row between picked-exercise">
              <span className="grow"><strong>{selectedExercise.name}</strong> · {selectedExercise.muscle}</span>
              <button className="wp-ghost" onClick={() => setAddId(0)}>換動作</button>
            </div>
            <div className="wp-stepper wp-stepper--small" aria-label="目標組數">
              <button onClick={() => setAddSets(Math.max(1, addSets - 1))} aria-label="減少組數">−</button>
              <span><strong>{addSets}</strong> 組</span>
              <button onClick={() => setAddSets(addSets + 1)} aria-label="增加組數">＋</button>
            </div>
            <button className="wp-primary" onClick={addToPlan}>
              {selectedPlan ? `追加 ${addSets} 組（共 ${selectedPlan.sets + addSets} 組）` : '加入課表'}
            </button>
            </>
            )}
          </section>
        )}

        {item && exercise && !adding && (
          <>
            <div className="wp-title">
              <h2>{exercise.name}</h2>
              <p>
                {[exercise.nameEn, exercise.muscle, goal && `目標 ${item.sets} 組 × ${goal}`].filter(Boolean).join(' · ')}
              </p>
              <details className="wp-demo" open={showDemo} onToggle={event => setShowDemo(event.currentTarget.open)}>
                <summary>動作示範</summary>
                {showDemo && <ExercisePreview exercise={exercise} />}
              </details>
              <p className="wp-prev">
                {prev
                  ? `上次（${prev.date.slice(5)}）：${prev.sets.map((s) => oneSet(s, timed)).join('、')}`
                  : done.length
                    ? `本次已完成 ${done.length} 組。`
                    : timed
                      ? '第一次計時，記下動作穩定的秒數。'
                      : '第一次記錄，先從輕重量開始。'}
              </p>
              {cueDraft != null ? (
                <div className="wp-cue-edit">
                  <input
                    autoFocus
                    value={cueDraft}
                    aria-label={`${exercise.name}的動作備註`}
                    placeholder="例：座椅第 3 格、下放慢一點"
                    onChange={(e) => setCueDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void saveCue() }}
                  />
                  <button className="wp-ghost" onClick={() => setCueDraft(null)}>取消</button>
                  <button className="wp-primary" onClick={saveCue}>儲存</button>
                </div>
              ) : exercise.cue ? (
                <button className="wp-cue" onClick={() => setCueDraft(exercise.cue ?? '')} aria-label={`修改動作備註：${exercise.cue}`}>
                  <span>備註：{exercise.cue}</span>
                  <small>修改</small>
                </button>
              ) : (
                <button className="wp-link wp-swap" onClick={() => setCueDraft('')}>＋ 加上動作備註</button>
              )}
              {hint && <p className="wp-hint">{hint}</p>}
              {done.length === 0 ? (
                <button className="wp-link wp-swap" aria-expanded={swapping} onClick={() => setSwapping((v) => !v)}>
                  {swapping ? '取消替換' : '器材被占用？替換動作'}
                </button>
              ) : (
                <button className="wp-link wp-swap" onClick={undoSet}>復原上一組</button>
              )}
            </div>

            {swapping && done.length === 0 && (
              <section className="wp-panel">
                <small className="wp-swap-title">同樣訓練「{exercise.muscle}」的動作</small>
                {alternatives.length ? (
                  <div className="wp-swap-list">
                    {alternatives.map((a) => (
                      <button key={a.id} className="wp-ghost" onClick={() => swapTo(a)}>
                        {a.name}
                        {a.nameEn && <small>{a.nameEn}</small>}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="wp-prev">「我的動作」裡沒有其他{exercise.muscle}動作，可先到動作庫加入。</p>
                )}
              </section>
            )}

            {resting ? (
              <section className={timed ? 'wp-panel wp-rest' : 'wp-panel wp-rest wp-rest--strength'} aria-live="polite">
                <small>組間休息</small>
                <div className="wp-clock">{Math.floor(restLeft / 60)}:{String(restLeft % 60).padStart(2, '0')}</div>
                <div className="wp-last">剛完成第 {done.length} 組 · {done.length > 0 && oneSet(done[done.length - 1], exercise.timed)}</div>
                <div className="wp-row">
                  <button className="wp-ghost" onClick={() => setRestEnd(restEnd + 30000)}>＋30 秒</button>
                  <button className="wp-primary" onClick={() => setRestEnd(0)}>略過休息</button>
                </div>
              </section>
            ) : (
              <section className="wp-panel">
                <div className="wp-steppers">
                  {!timed && <Stepper label="重量 kg" value={weight} step={2.5} onChange={setWeight} />}
                  <Stepper label={timed ? '撐住秒數' : '次數'} value={reps} step={timed ? 5 : 1} onChange={setReps} />
                </div>
                <div className="wp-rir" role="group" hidden={timed} aria-label="這一組剩餘可完成次數（RIR，選填）">
                  <small>還能再做幾下（選填）</small>
                  <div>
                    {[0, 1, 2, 3, 4].map((n) => (
                      <button key={n} className={rir === n ? 'on' : ''} aria-pressed={rir === n} onClick={() => setRir(rir === n ? null : n)}>
                        {n === 4 ? '4+' : n}
                      </button>
                    ))}
                  </div>
                </div>
                {error && <p role="alert">{error}</p>}
                <button className="wp-primary wp-big" disabled={!!error} onClick={completeSet}>
                  {exerciseDone ? '再加一組' : `完成第 ${done.length + 1} 組`}
                </button>
              </section>
            )}

            <ol className="wp-sets" aria-label="訓練組數">
              {Array.from({ length: target }, (_, i) => {
                const s = done[i]
                return (
                  <li key={i} className={s ? 'done' : i === done.length ? 'current' : ''}>
                    <span className="wp-set-no">{s ? '✓' : i + 1}</span>
                    <span className="grow">第 {i + 1} 組</span>
                    <span>{s ? `${oneSet(s, exercise.timed)}${s.rir != null ? ` · RIR ${s.rir}` : ''}` : i === done.length ? '進行中' : '待完成'}</span>
                  </li>
                )
              })}
            </ol>

            <footer className="wp-nav">
              <button className="wp-ghost" disabled={idx === 0} onClick={() => go(idx - 1)}>上一個</button>
              {isLast ? (
                <button className={exerciseDone ? 'wp-primary' : 'wp-ghost'} onClick={finish}>完成訓練</button>
              ) : (
                <button className={exerciseDone ? 'wp-primary' : 'wp-ghost'} onClick={() => go(idx + 1)}>下一個動作</button>
              )}
            </footer>
            {!isLast && session.sets.length > 0 && <button className="wp-link" onClick={finish}>就練到這裡，提前完成</button>}
          </>
        )}
      </div>
    </div>
  )
}

function Stepper(props: { label: string; value: number; step: number; onChange: (n: number) => void }) {
  const { label, value, step, onChange } = props
  const set = (n: number) => onChange(Math.max(0, Math.round(n * 100) / 100))
  return (
    <div className="wp-stepper">
      <small>{label}</small>
      <div>
        <button onClick={() => set(value - step)} aria-label={`${label} 減少`}>−</button>
        <NumInput ariaLabel={label} value={value} onChange={set} />
        <button onClick={() => set(value + step)} aria-label={`${label} 增加`}>＋</button>
      </div>
    </div>
  )
}
