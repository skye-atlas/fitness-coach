import { dailyBalance, gramsLeft } from '../balance'
import type { MealLog } from '../db'
import type { DayGoals } from '../goals'
import { r0 } from '../nutrition'

function energyText(kcal: number, done: boolean) {
  const amount = r0(Math.abs(kcal))
  if (amount === '0') return kcal === 0 ? '熱量符合目標' : '熱量接近目標'
  if (kcal < 0) return `超出目標 ${amount} kcal`
  return `${done ? '距目標' : '今日剩餘'} ${amount} kcal`
}

function proteinStatus(left: number | null, done: boolean) {
  if (left == null) return '蛋白質待補填'
  if (left <= 0) return '蛋白質已達標'
  return `蛋白質${done ? '還差' : ''} ${gramsLeft(left)}`
}

export default function DailyBalance({ goals, logs, done }: { goals: DayGoals; logs: MealLog[]; done: boolean }) {
  const { kcal, protein } = dailyBalance(goals, logs)
  return (
    <section className="meal-review" aria-label={done ? '今天的飲食回顧' : '今日剩餘'}>
      {done && <h3>今天的飲食回顧</h3>}
      <p>{energyText(kcal, done)} <span>· {proteinStatus(protein, done)}</span></p>
    </section>
  )
}
