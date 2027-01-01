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

function cell(total: ReturnType<typeof totals>, key: keyof PartialMacros, unit: string, showUnit = false) {
  const missing = total.missing(key)
  const value = display(total.sum[key], unit) + (showUnit ? ' ' + unit : '')
  if (!missing) return value
  return <span className="meal-preview-gap">{missing === total.count ? '待補' : '已知 ' + value}</span>
}

function display(value: number, unit: string) {
  if (value > 0 && value < 0.1) return '<0.1'
  return unit === 'kcal' && value >= 1 ? r0(value) : String(Math.round(value * 10) / 10)
}

function gaps(total: ReturnType<typeof totals>) {
  return FIELDS.flatMap(([key, label]) => {
    const n = total.missing(key)
    return n ? [label + ' ' + n + ' 項待補'] : []
  }).join(' · ')
}

/** 只讀取所選日期的實際紀錄。試算項目就是將要送出的餐點，未確認的固定早餐不會自動算進來。 */
export default function MealPreview({ date, logs, replacing, goals, items, batchLabel }: PreviewContext & {
  items: PartialMacros[]
  batchLabel?: string
}) {
  const before = totals(logs)
  const addition = totals(items)
  const excluded = new Set(replacing?.map(row => row.id))
  // 原餐點仍列在「目前」，取代後不再計入既有缺漏。
  const retained = logs.filter(row => !excluded.has(row.id))
  const after = totals([...retained, ...items])
  const kcal = goals.kcalGoal - after.sum.kcal
  const protein = after.missing('protein') ? null : goals.proteinGoal - after.sum.protein
  const currentGaps = gaps(addition)
  const priorGaps = gaps(replacing ? totals(retained) : before)
  const title = replacing ? '取代這份餐點後' : '加入這份餐點後'
  const today = date === ymd(new Date())
  const energy = Math.abs(kcal) < 0.5 ? '熱量接近目標'
    : kcal < 0 ? `超出目標 ${r0(-kcal)} kcal`
    : `${today ? '今日剩餘' : '當日剩餘'} ${r0(kcal)} kcal`
  const proteinTip = protein == null ? '' : protein <= 0 ? '蛋白質達標' : '蛋白質還差 ' + gramsLeft(protein)
  const change = replacing ? '取代後' : '加入後'
  const comparison = (
    <table aria-label="完整營養比較">
      <thead><tr>
        <th scope="col">營養</th><th scope="col">目前</th><th scope="col">本次</th><th scope="col">{change}</th>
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
  )
  return (
    <section className="meal-preview" aria-label={title}>
      {batchLabel ? (
        <div className="meal-preview-summary">
          <h3 className="ai-batch"><span>{batchLabel}</span><span>{cell(addition, 'kcal', 'kcal', true)}</span></h3>
          <dl>
            {FIELDS.slice(1).map(([key, label, unit]) => (
              <div key={key}><dt>{label}</dt><dd>{cell(addition, key, unit, true)}</dd></div>
            ))}
          </dl>
        </div>
      ) : <><h3>{title}</h3>{comparison}</>}
      {currentGaps && <p className="meal-preview-gap">本次餐點 · {currentGaps}</p>}
      {priorGaps && <p className="meal-preview-gap">既有紀錄 · {priorGaps}</p>}
      <p aria-live="polite" aria-atomic="true">
        {batchLabel && change + '，'}{energy}{proteinTip && <>，<span>{proteinTip}</span></>}。
      </p>
      {batchLabel && <details>
        <summary>查看完整營養比較</summary>
        {comparison}
      </details>}
    </section>
  )
}
