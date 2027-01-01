import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useId, useState } from 'react'
import type { Breakfast } from '../breakfast'
import { MIN_MEAL_KCAL, gramsLeft, mealBudget, type Budget, type MainMeal } from '../budget'
import { db, type MealLog, type MealType } from '../db'
import type { DayGoals } from '../goals'
import { r0, sumMacros, type PartialMacros } from '../nutrition'
import './meal-allocation.css'

type Props = {
  today: string
  goals: DayGoals
  logs: MealLog[]
  breakfast: Breakfast
  onAdd: (meal: MealType) => void
}

const LABEL = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '點心' } as const
const SPLITS = [
  { label: '平均分配', lunch: 0.5 },
  { label: '午餐多一點', lunch: 0.6 },
  { label: '晚餐多一點', lunch: 0.4 },
]

function energyText(kcal: number, review: boolean) {
  const amount = r0(Math.abs(kcal))
  if (amount === '0') return kcal === 0 ? '熱量符合目標' : '熱量接近目標'
  if (kcal < 0) return `超出目標 ${amount} kcal`
  return `${review ? '距目標' : '今日剩餘'} ${amount} kcal`
}

function proteinStatus(left: number | null, review: boolean) {
  if (left == null) return '蛋白質待補填'
  if (left <= 0) return '蛋白質已達標'
  return `蛋白質${review ? '還差' : ''} ${gramsLeft(left)}`
}

export default function MealBudget(props: Props) {
  const { today, goals, logs, breakfast } = props
  const mark = useLiveQuery(async () => (await db.dayMarks.get(today)) ?? null, [today])
  if (!breakfast.ready || mark === undefined) return null
  const actual = mealBudget(goals, logs, [], mark?.date === today ? mark.skippedMeals : undefined)
  const done = mark?.date === today && mark.dietDone && logs.length > 0
  if (done || !actual.meals.length) {
    const title = done ? '今天的飲食回顧' : '今日營養總結'
    return (
      <section className="meal-review" aria-label={title}>
        <h3>{title}</h3>
        <p>{energyText(actual.kcal, true)} · {proteinStatus(actual.actualProteinLeft, true)}</p>
      </section>
    )
  }
  return <Allocation key={today} {...props} actual={actual} />
}

function Allocation({ actual, logs, goals, breakfast, onAdd }: Props & { actual: Budget }) {
  const [expanded, setExpanded] = useState(false)
  const [include, setInclude] = useState(false)
  const [lunchShare, setLunchShare] = useState(0.5)
  const panelId = useId()
  const hasPending = breakfast.pending.length > 0
  const trial = include && hasPending
  useEffect(() => {
    if (!hasPending) setInclude(false)
  }, [hasPending])
  const estimate = trial ? mealBudget(goals, logs, breakfast.pending, actual.skippedMeals) : actual
  const divide = estimate.meals.length === 2
  const low = !estimate.perMeal || estimate.perMeal.kcal < MIN_MEAL_KCAL

  function mainRow(meal: MainMeal) {
    if (!estimate.meals.includes(meal)) return <RecordedRow label={LABEL[meal]} items={logs.filter((l) => l.meal === meal)} />
    const share = !divide ? 1 : meal === 'lunch' ? lunchShare : 1 - lunchShare
    // 最後一餐承接取整的差額，兩行的熱量才會加回顯示的剩餘量。
    const kcal = divide && meal === 'dinner'
      ? Math.round(estimate.kcal) - Math.round(estimate.kcal * lunchShare)
      : Math.round(estimate.kcal * share)
    const protein = estimate.protein == null ? null : estimate.protein * share
    return (
      <tr>
        <th scope="row"><button type="button" onClick={() => onAdd(meal)} aria-label={`記錄${LABEL[meal]}`}>{LABEL[meal]} <span aria-hidden="true">＋</span></button></th>
        <td>{low ? '—' : `約 ${kcal} kcal`}</td>
        <td>{low || protein == null || protein <= 0 ? '—' : protein < 1 ? '不到 1 g' : `約 ${gramsLeft(protein)}`}</td>
      </tr>
    )
  }

  return (
    <section className="meal-allocation" aria-label="餐次分配">
      <p className="meal-balance">{energyText(actual.kcal, false)} <span>· {proteinStatus(actual.actualProteinLeft, false)}</span></p>
      <button type="button" className="meal-toggle" aria-expanded={expanded} aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}>
        {expanded ? '收合餐次分配' : '查看餐次分配'}
        <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16"><path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
      </button>
      <div id={panelId} hidden={!expanded}>
        {hasPending && (
          <label className="meal-project">
            <input type="checkbox" aria-label="納入預定早餐試算" checked={trial} onChange={(e) => setInclude(e.target.checked)} />
            納入預定早餐試算
            {!trial && <span>{r0(breakfast.pendingTotal.kcal)} kcal</span>}
          </label>
        )}
        {divide && !low && (
          <div className="meal-splits" role="group" aria-label="午晚餐比例">
            {SPLITS.map(({ label, lunch }) => (
              <button type="button" key={label} aria-pressed={lunchShare === lunch} onClick={() => setLunchShare(lunch)}>{label}</button>
            ))}
          </div>
        )}
        <div aria-live="polite">
          <table aria-label="餐次分配明細">
            <thead><tr><th scope="col">餐次</th><th scope="col">熱量</th><th scope="col">蛋白質</th></tr></thead>
            <tbody>
              <RecordedRow label="早餐" items={logs.filter((l) => l.meal === 'breakfast')} />
              {trial && <RecordedRow label="早餐試算" trial items={breakfast.pending} />}
              {mainRow('lunch')}
              {mainRow('dinner')}
              <RecordedRow label="點心" items={logs.filter((l) => l.meal === 'snack')} />
            </tbody>
          </table>
          {low && <p>{trial ? '試算後' : ''}剩餘熱量不多，照平常安排，留意整週平均即可。</p>}
          {trial && !low && estimate.protein != null && estimate.protein <= 0 && actual.actualProteinLeft != null && actual.actualProteinLeft > 0 &&
            <p>若吃完預定早餐，蛋白質就能達標。</p>}
          {estimate.protein == null && <p>有餐點沒填蛋白質，補填後才能分配。</p>}
        </div>
      </div>
    </section>
  )
}

function RecordedRow({ label, items, trial = false }: { label: string; items: PartialMacros[]; trial?: boolean }) {
  if (!items.length) return null
  const total = sumMacros(items)
  return (
    <tr className="meal-history">
      <th scope="row">{label}{!trial && <span role="img" aria-label="已記錄"> ✓</span>}</th>
      <td>{r0(total.kcal)} kcal</td>
      <td>{items.some((item) => item.protein == null) ? '待補填' : `${r0(total.protein)} g`}</td>
    </tr>
  )
}
