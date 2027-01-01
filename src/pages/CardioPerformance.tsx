import { activityOf, cardioComparison, settingText } from '../cardio'
import type { CardioLog } from '../db'
import WeekBars from './WeekBars'

/** 只比較已儲存的資料。補登的草稿另依表單日期查找上一次，不混用。 */
export default function CardioPerformance({ logs, today, activity }: { logs: CardioLog[]; today: string; activity: string }) {
  const comparison = cardioComparison(logs, activity, today)
  if (!comparison) return null
  const { latest, heart, effort, distance } = comparison
  const label = activityOf(activity).label
  const hasComparison = !!(distance || heart || effort)
  const conditions = settingText(latest)
  const meters = activityOf(activity).meters
  const km = (n: number) => meters ? Math.round(n * 1000) : +n.toFixed(3)
  const minutes = logs.filter(l => l.activity === activity).map(l => ({ date: l.date, value: l.minutes }))
  return (
    <section className="card cardio-performance" aria-label={label + '表現'}>
      <h2>{label}表現</h2>
      <p className="muted">最近一次 {latest.date.slice(5)} · {latest.minutes} 分鐘{conditions && ' · ' + conditions}</p>
      {hasComparison && <dl>
        {heart && <div>
          <dt>平均心率 <small>對照 {heart.date.slice(5)}</small></dt>
          <dd>{heart.avgHr} → {latest.avgHr} 下／分</dd>
        </div>}
        {effort && <div>
          <dt>主觀強度 <small>對照 {effort.date.slice(5)}</small></dt>
          <dd>{effort.rpe} → {latest.rpe} 級</dd>
        </div>}
        {distance && <div>
          <dt>實際距離 <small>對照 {distance.date.slice(5)}</small></dt>
          <dd>{km(distance.distanceKm!)} → {km(latest.distanceKm!)} {meters ? 'm' : 'km'}</dd>
        </div>}
      </dl>}
      {(heart || effort) && <p className="note">心率與強度只比較相同設定、時間相差 5 分鐘以內的紀錄。</p>}
      {distance && <p className="note">距離只比較相同時長的實測值。</p>}
      {!hasComparison && <p className="note">還沒有條件相近的紀錄可比較。</p>}
      <details>
        <summary>近四週時間</summary>
        <WeekBars end={today} unit="分鐘" entries={minutes} />
      </details>
    </section>
  )
}
