import { gramsLeft, mealBudget, MIN_MEAL_KCAL } from '../budget'
import type { MealLog, MealType } from '../db'
import type { DayGoals } from '../goals'
import { r0, sumMacros, ymd, type PartialMacros } from '../nutrition'
import './meal-preview.css'

export interface PreviewContext {
  date: string
  meal: MealType
  logs: MealLog[]
  goals: DayGoals
  skippedMeals?: MealType[]
}

const FIELDS = [
  ['kcal', '熱量', 'kcal'], ['protein', '蛋白質', 'g'], ['carbs', '碳水', 'g'], ['fat', '脂肪', 'g'],
] as const

// 有任一筆缺值時，該欄總量仍是未知。已明確輸入的 0 則照常顯示。
function totals(rows: PartialMacros[]): PartialMacros {
  const sum = sumMacros(rows)
  return {
    kcal: sum.kcal,
    protein: rows.some(r => r.protein == null) ? undefined : sum.protein,
    carbs: rows.some(r => r.carbs == null) ? undefined : sum.carbs,
    fat: rows.some(r => r.fat == null) ? undefined : sum.fat,
  }
}

function display(value: number | undefined, unit: string) {
  if (value == null) return <span className="meal-preview-gap">待補</span>
  if (value > 0 && value < 0.1) return '<0.1'
  return unit === 'kcal' && value >= 1 ? r0(value) : String(Math.round(value * 10) / 10)
}

/** 只讀取所選日期的實際紀錄。試算項目就是將要送出的餐點，未確認的固定早餐不會自動算進來。 */
export default function MealPreview({ date, meal, logs, goals, items, skippedMeals }: PreviewContext & { items: PartialMacros[] }) {
  const before = totals(logs)
  const addition = totals(items)
  const after = totals([...logs, ...items])
  const { kcal, protein, meals } = mealBudget(goals, logs, items, skippedMeals)
  const today = date === ymd(new Date())
  const dinner = today && meal === 'lunch' && meals.includes('dinner') && kcal >= MIN_MEAL_KCAL
  const energy = Math.abs(kcal) < 0.5 ? '熱量接近目標'
    : kcal < 0 ? `超出目標 ${r0(-kcal)} kcal`
    : `${dinner ? '晚餐參考' : today ? '今日剩餘' : '當日剩餘'} ${r0(kcal)} kcal`
  const proteinTip = protein == null ? '蛋白質待補填' : protein <= 0 ? '蛋白質達標' : '蛋白質還差 ' + gramsLeft(protein)
  return (
    <section className="meal-preview" aria-label="加入這份餐點後">
      <h3>加入這份餐點後</h3>
      <table>
        <thead><tr>
          <th scope="col">營養</th><th scope="col">目前</th><th scope="col">本次</th><th scope="col">加入後</th>
        </tr></thead>
        <tbody>
          {FIELDS.map(([key, label, unit]) => (
            <tr key={key}>
              <th scope="row">{label} <small>{unit}</small></th>
              <td>{display(before[key], unit)}</td>
              <td>{display(addition[key], unit)}</td>
              <td>{display(after[key], unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p aria-live="polite" aria-atomic="true">{energy}，<span>{proteinTip}</span>。</p>
    </section>
  )
}
