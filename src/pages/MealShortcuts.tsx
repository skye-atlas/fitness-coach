import { useMemo, useState } from 'react'
import type { MealLog } from '../db'
import type { NewMeal } from '../meals'
import { groupDishes, newDishId, repeatDish, type Dish } from '../dishes'
import { addDays, r0, sumMacros } from '../nutrition'
import { MEAL_LABEL } from './Home'
import MealPreview, { type PreviewContext } from './MealPreview'
import './meal-shortcuts.css'

interface Props {
  history?: MealLog[]
  context: PreviewContext
  onPick: (item: MealLog) => void
  onAdd: (items: NewMeal[]) => void
  saving: boolean
}

export function MealShortcuts({ history, context, onPick, onAdd, saving }: Props) {
  const { date, meal } = context
  const [common, setCommon] = useState(false)
  const [selected, setSelected] = useState<{ dish: Dish; id: string }>()
  const [factor, setFactor] = useState(1)
  const recent = useMemo(() => {
    const byName = new Map<string, { dish: Dish; count: number }>()
    for (const dish of groupDishes((history ?? []).filter(item => item.meal === meal))) {
      if (dish.items.some(i => i.slot)) continue
      const key = (dish.items[0].dishName ?? dish.items[0].name).trim().toLowerCase()
      const hit = byName.get(key)
      if (hit) hit.count++
      else byName.set(key, { dish, count: 1 })
    }
    return [...byName.values()]
  }, [history, meal])
  if (!recent.length) return <p className="note">還沒有可重用的{MEAL_LABEL[meal]}紀錄。</p>
  const frequent = recent.filter(row => row.count > 1).sort((a, b) => b.count - a.count)
  function pick(dish: Dish) {
    if (!dish.items[0].dishId && dish.items[0].source !== 'ai') return onPick(dish.items[0])
    setSelected({ dish, id: newDishId() })
    setFactor(1)
  }
  if (selected) {
    const items = repeatDish(selected.dish, date, meal, factor, selected.id)
    return <div className="meal-shortcuts">
      <div className="row">
        <strong className="grow">{selected.dish.name}</strong>
        <button className="btn small" onClick={() => setSelected(undefined)}>重新選擇</button>
      </div>
      <p className="note">{selected.dish.items.map(i => i.name).join('、')}</p>
      <label className="field">上次的食用份量
        <select value={factor} onChange={e => setFactor(Number(e.target.value))}>
          {[0.25, 0.5, 0.75, 1, 1.5, 2].map(n => <option key={n} value={n}>{n} 倍</option>)}
        </select>
      </label>
      <MealPreview {...context} items={items} />
      <button className="btn primary block" disabled={saving}
        onClick={() => onAdd(items)}>加入{MEAL_LABEL[meal]}</button>
    </div>
  }
  return <div className="meal-shortcuts">
    {frequent.length > 0 && <div className="seg">
      <button type="button" className={!common ? 'on' : ''} aria-pressed={!common} onClick={() => setCommon(false)}>最近紀錄</button>
      <button type="button" className={common ? 'on' : ''} aria-pressed={common} onClick={() => setCommon(true)}>常吃的{MEAL_LABEL[meal]}</button>
    </div>}
    {(common ? frequent : recent).slice(0, 6).map(({ dish, count }) => {
      const first = dish.items[0]
      return <button key={first.id} type="button" className="meal-history-row" onClick={() => pick(dish)}>
        <span>{dish.name} <small>{common ? count + ' 次' : first.date === addDays(date, -1) ? '昨天' : first.date.slice(5)}</small></span>
        <strong>{r0(sumMacros(dish.items).kcal)} kcal ＋</strong>
      </button>
    })}
  </div>
}
