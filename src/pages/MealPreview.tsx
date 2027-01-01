import { gramsLeft } from '../balance'
import type { MealLog, MealType } from '../db'
import type { DayGoals } from '../goals'
import { r0, sumMacros, ymd, type PartialMacros } from '../nutrition'
import './meal-preview.css'

export interface PreviewContext {
  date: string
  meal: MealType
  logs: MealLog[]
  replacing?: MealLog[]
  goals: DayGoals
}

const FIELDS = [
  ['kcal', '熱量', 'kcal'], ['protein', '蛋白質', 'g'], ['carbs', '碳水', 'g'], ['fat', '脂肪', 'g'],
] as const

// 部分有值時顯示已知小計，不能用這個小計判定達標。
function totals(rows: PartialMacros[]) {
  const sum = sumMacros(rows)
  return {
    sum, count: rows.length,
    missing: (key: keyof PartialMacros) => rows.filter(row => row[key] == null).length,
  }
}

function cell(total: ReturnType<typeof totals>, key: keyof PartialMacros, unit: string) {
  const missing = total.missing(key)
  if (!missing) return display(total.sum[key], unit)
  if (missing === total.count) return <span className="meal-preview-gap">待補</span>
  return <span className="meal-preview-gap">已知 {display(total.sum[key], unit)}</span>
}

function display(value: number, unit: string) {
  if (value > 0 && value < 0.1) return '<0.1'
  return unit === 'kcal' && value >= 1 ? r0(value) : String(Math.round(value * 10) / 10)
}

/** 只讀取所選日期的實際紀錄。試算項目就是將要送出的餐點，未確認的固定早餐不會自動算進來。 */
export default function MealPreview({ date, logs, replacing, goals, items }: PreviewContext & { items: PartialMacros[] }) {
  const before = totals(logs)
  const addition = totals(items)
  const excluded = new Set(replacing?.map(row => row.id))
  const after = totals([...logs.filter(row => !excluded.has(row.id)), ...items])
  const kcal = goals.kcalGoal - after.sum.kcal
  const protein = after.missing('protein') ? null : goals.proteinGoal - after.sum.protein
  const missing = FIELDS.filter(([key]) => after.missing(key)).map(([key, label]) => label + ' ' + after.missing(key) + ' 項待補')
  const title = replacing ? '取代這份餐點後' : '加入這份餐點後'
  const today = date === ymd(new Date())
  const energy = Math.abs(kcal) < 0.5 ? '熱量接近目標'
    : kcal < 0 ? `超出目標 ${r0(-kcal)} kcal`
    : `${today ? '今日剩餘' : '當日剩餘'} ${r0(kcal)} kcal`
  const proteinTip = protein == null ? '' : protein <= 0 ? '蛋白質達標' : '蛋白質還差 ' + gramsLeft(protein)
  return (
    <section className="meal-preview" aria-label={title}>
      <h3>{title}</h3>
      <table>
        <thead><tr>
          <th scope="col">營養</th><th scope="col">目前</th><th scope="col">本次</th><th scope="col">{replacing ? '取代後' : '加入後'}</th>
        </tr></thead>
        <tbody>
          {FIELDS.map(([key, label, unit]) => (
            <tr key={key}>
              <th scope="row">{label} <small>{unit}</small></th>
              <td>{cell(before, key, unit)}</td>
              <td>{cell(addition, key, unit)}</td>
              <td>{cell(after, key, unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {missing.length > 0 && <p className="meal-preview-gap">{missing.join(' · ')}</p>}
      <p aria-live="polite" aria-atomic="true">{energy}{proteinTip && <>，<span>{proteinTip}</span></>}。</p>
    </section>
  )
}
