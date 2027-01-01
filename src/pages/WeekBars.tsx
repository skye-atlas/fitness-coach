import { Bar } from '../components'
import { addDays } from '../nutrition'

/** 含基準日在內，每七天分一段。只加總實際記錄，空白週表示沒有紀錄。 */
export default function WeekBars({ end, unit, entries }: {
  end: string
  unit: '組' | '分鐘'
  entries: { date: string; value: number }[]
}) {
  const weeks = [3, 2, 1, 0].map(n => {
    const to = addDays(end, -7 * n)
    const from = addDays(to, -6)
    const total = entries.reduce((sum, e) => e.date >= from && e.date <= to ? sum + e.value : sum, 0)
    return { from, to, total }
  })
  const max = Math.max(...weeks.map(w => w.total))
  return (
    <div className="trend-weeks" role="group" aria-label="近四週紀錄">
      {weeks.map(({ from, to, total }) => (
        <div key={to}>
          <span>{from.slice(5)} – {to.slice(5)}</span>
          <Bar value={total} max={max} />
          <span>{total ? `${+total.toFixed(1)} ${unit}` : '—'}</span>
        </div>
      ))}
    </div>
  )
}
