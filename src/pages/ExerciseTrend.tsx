import { useId, useState } from 'react'
import type { Exercise, WorkoutSession, WorkoutSet } from '../db'
import { daysBetween } from '../nutrition'
import { sessionStatus, setsText } from '../workout'
import WeekBars from './WeekBars'

interface Props {
  exercise: Exercise
  sets: WorkoutSet[]
  sessions: WorkoutSession[]
  /** 以使用者點開的那天為基準，查看舊紀錄時不帶入之後的表現。 */
  date: string
  today: string
}

const signed = (value: number) => (value > 0 ? '+' : '') + value

function comparison(now: WorkoutSet[], prev: WorkoutSet[], timed: boolean, weight: number) {
  const unit = timed ? '秒' : '次'
  const load = timed ? '計時' : weight === 0 ? '徒手' : `${weight} kg`
  if (!prev.length) return `上次沒有 ${load} 的紀錄，暫不比較。`
  if (now.length !== prev.length) {
    const peak = (sets: WorkoutSet[]) => Math.max(...sets.map(s => s.reps))
    return `${load} 組數不同，單組最高 ${signed(peak(now) - peak(prev))} ${unit}。`
  }
  const total = (sets: WorkoutSet[]) => sets.reduce((n, s) => n + s.reps, 0)
  return `${load}・各 ${now.length} 組，合計 ${total(prev)} → ${total(now)} ${unit}（${signed(total(now) - total(prev))} ${unit}）`
}

function Trend({ exercise, sessions, date, today, timed }: Omit<Props, 'sets'> & { timed: boolean }) {
  const days = new Map<string, WorkoutSet[]>()
  let active = false
  // 同日舊資料可能分成多筆，依建立順序合計。只比較相同動作與當時的計量單位。
  for (const s of [...sessions].reverse()) {
    if (s.date > date) continue
    const rows = s.sets.filter(x => x.exerciseId === exercise.id && (x.timed ?? !!exercise.timed) === timed)
    if (!rows.length) continue
    if (s.date === date && sessionStatus(s, today) === 'active') active = true
    days.set(s.date, [...(days.get(s.date) ?? []), ...rows])
  }

  const entries = [...days]
  const current = days.get(date)!
  const previous = entries.at(-2)
  const weight = timed ? 0 : Math.max(...current.map(s => s.weight))
  const matched = (s: WorkoutSet) => timed || s.weight === weight
  const best = entries.flatMap(([day, sets]) => sets.filter(matched).map(s => ({ day, reps: s.reps })))
    .reduce((a, b) => a.reps > b.reps ? a : b)
  const tag = timed ? '' : weight === 0 ? '徒手' : `${weight} kg`
  const rir = current.map(s => s.rir).filter((v): v is number => v != null)

  return (
    <div className="exercise-analysis">
      <div className="row between">
        <strong>{timed ? '計時' : '計次'}表現</strong>
        <span>{active ? '訓練進行中' : previous ? `距上次 ${daysBetween(previous[0], date)} 天` : '首次紀錄'}</span>
      </div>
      <dl>
        <div><dt>本次 {date.slice(5)}</dt><dd>{setsText(current, timed)}</dd></div>
        {previous && <div><dt>上次 {previous[0].slice(5)}</dt><dd>{setsText(previous[1], timed)}</dd></div>}
      </dl>
      {previous && !active && <p className="trend-change">{comparison(current.filter(matched), previous[1].filter(matched), timed, weight)}</p>}
      {!timed && rir.length === current.length && <p>本次最低剩餘次數（RIR）{Math.min(...rir)} 下</p>}
      <p>{tag} 單組最佳 <strong>{best.reps} {timed ? '秒' : '次'}</strong> · {best.day}</p>
      <strong className="trend-caption">近四週組數</strong>
      <WeekBars end={date} unit="組" entries={entries.map(([day, sets]) => ({ date: day, value: sets.length }))} />
    </div>
  )
}

export default function ExerciseTrend({ exercise, sessions, sets, date, today }: Props) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const units = [...new Set(sets.map(s => s.timed ?? !!exercise.timed))]
  return (
    <div className="exercise-trend">
      <button type="button" className="trend-toggle" aria-controls={id} aria-expanded={open}
        aria-label={`${open ? '收合' : '查看'}${exercise.name}趨勢`} aria-describedby={id + '-sets'} onClick={() => setOpen(!open)}>
        <span><b>{exercise.name}</b><span id={id + '-sets'} className="num">{setsText(sets, exercise.timed)}</span></span>
        <span>趨勢 <span aria-hidden="true">{open ? '▴' : '▾'}</span></span>
      </button>
      <div hidden={!open} id={id} role="region" aria-label={exercise.name + '趨勢'}>
        {open && units.map(timed => <Trend key={String(timed)} exercise={exercise} sessions={sessions} date={date} today={today} timed={timed} />)}
      </div>
    </div>
  )
}
