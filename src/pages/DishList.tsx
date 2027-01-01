import { useState } from 'react'
import type { MealLog } from '../db'
import { dishNutrition, groupItems, type Dish } from '../dishes'
import { hasMacroGap, logDetail, logName, r0, sumMacros } from '../nutrition'
import { DishRecipe, RepeatDish } from './DishActions'
import './dish-list.css'

interface Props {
  dishes: Dish[]
  today: string
  onReplace: (dish: Dish) => void
  onEdit: (id: number) => void
  onRemove: (rows: MealLog[]) => void
  onChange: (message: string) => void
}

export default function DishList(props: Props) {
  return <div className="dish-list">
    {props.dishes.map(dish =>
      <DishRow {...props} key={dish.items[0].id} dish={dish} />
    )}
  </div>
}

function DishRow({ dish, dishes, onEdit, onRemove, onChange, onReplace, today }: Props & { dish: Dish }) {
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  const [action, setAction] = useState<'name' | 'merge' | 'split' | 'recipe' | 'repeat'>()
  const [error, setError] = useState('')
  const { name, items } = dish
  const first = items[0]
  const composed = !!first.dishId || items.length > 1 || name !== logName(first)
  const notes = items.filter(row => row.detail && (row.source === 'ai' || row.grams != null || (row.dishId && !row.recipeId && !row.slot)))
  const sources = items.some(row => row.source === 'ai')
  const others = dishes.filter(other => other !== dish)
  const imported = items.every(row => row.source === 'ai' && !row.slot)
  // 僅在同日同餐、同一批次的每道料理都完整時，提供整批取代。
  const batch = first.importId ? dishes.filter(d => d.items.some(i => i.importId === first.importId)) : []
  const whole = batch.length > 1 && batch.every(d => d.items.every(i => i.importId === first.importId && i.source === 'ai' && !i.slot))
  const done = (msg: string) => { close(); onChange(msg) }

  function close() {
    setOpen(false)
    setMore(false)
    setAction(undefined)
    setError('')
  }

  async function regroup(rows: MealLog[], label: string) {
    try {
      await groupItems(rows, label)
      close()
      onChange(action === 'split' ? '已拆分餐點。' : action === 'merge' ? '已合併餐點。' : '已更新餐點名稱。')
    } catch {
      setError('無法更新，請確認餐點後重試。')
    }
  }

  return <div className="dish">
    <button type="button" id={'meal-' + first.id} className="home-fold-toggle dish-summary"
      aria-expanded={open} aria-controls={'dish-' + first.id} onClick={() => open ? close() : setOpen(true)}>
      <span className="grow">{name}{items.some(hasMacroGap) && <span className="gap-tag">待補填</span>}</span>
      <span className="num">{r0(sumMacros(items).kcal)} kcal</span>
    </button>
    <div id={'dish-' + first.id} hidden={!open} className="dish-detail">
      {open && <>
        {sources && <span className="ai-tag">AI 估算{items.some(row => row.edited) && ' · 已調整'}</span>}
        {composed && <div className="dish-ingredients">
          {items.map(row => <button key={row.id} type="button" aria-label={'編輯 ' + logName(row)} onClick={() => onEdit(row.id)}>
            <span className="grow">
              {logName(row)}
              {hasMacroGap(row) && <small>待補填</small>}
              {row.detail && !notes.includes(row) && <small>{logDetail(row)}</small>}
            </span>
            {row.grams != null && <span>{Math.round(row.grams * (row.portion ?? 1) * 10) / 10} g</span>}
            <span>{r0(row.kcal)} kcal</span><span aria-hidden="true">›</span>
          </button>)}
        </div>}
        {!composed && first.detail && !notes.length && <p className="note">{logDetail(first)}</p>}
        <p className="dish-macros">{dishNutrition(items)}</p>
        {notes.length > 0 && <details className="dish-notes">
          <summary>查看估算依據</summary>
          {notes.map(row => <p className="note" key={row.id}><b>{row.name}</b>　{logDetail(row)}</p>)}
        </details>}
        <div className="dish-controls">
          {composed
            ? <button className="btn small" onClick={() => { setAction('name'); setMore(false) }}>重新命名</button>
            : <button className="btn small" aria-label={'編輯 ' + logName(first)} onClick={() => onEdit(first.id)}>編輯餐點</button>}
          <button className="btn small" aria-label={'更多操作 ' + name} aria-expanded={more}
            onClick={() => { setMore(!more); setAction(undefined) }}>•••</button>
        </div>
        {more && <div className="dish-more">
          {imported && <button onClick={() => onReplace(dish)}>重新匯入這道</button>}
          {whole && <button onClick={() => onReplace({ name: batch.map(d => d.name).join('、'), items: batch.flatMap(d => d.items) })}>重新匯入本批（{batch.length} 道）</button>}
          {imported && <button onClick={() => setAction('recipe')}>存為食譜</button>}
          {first.date < today && !items.some(i => i.slot) && <button onClick={() => setAction('repeat')}>再記到今天</button>}
          {others.length > 0 && <button onClick={() => setAction('merge')}>合併餐點</button>}
          {items.length > 1 && <button onClick={() => setAction('split')}>拆分餐點</button>}
          <button className="remove-dish" aria-label={'刪除 ' + name} onClick={() => onRemove(items)}>刪除餐點</button>
        </div>}
        {action === 'recipe' && <DishRecipe dish={dish} onDone={done} />}
        {action === 'repeat' && <RepeatDish dish={dish} today={today} onDone={done} />}
        {action && action !== 'recipe' && action !== 'repeat' && <Regroup key={action} action={action} dish={dish} others={others}
          onSave={regroup} onCancel={() => { setAction(undefined); setError('') }} />}
        {error && <p role="alert" className="planner-error">{error}</p>}
      </>}
    </div>
  </div>
}

function Regroup({ action, dish, others, onSave, onCancel }: {
  action: 'name' | 'merge' | 'split'
  dish: Dish
  others: Dish[]
  onSave: (items: MealLog[], label: string) => Promise<void>
  onCancel: () => void
}) {
  const [label, setLabel] = useState(action === 'split' ? '' : dish.name)
  const [selected, setSelected] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const choices = action === 'merge' ? others : action === 'split'
    ? dish.items.map(item => ({ name: logName(item), items: [item] })) : []
  const picked = choices.filter(d => selected.includes(d.items[0].id)).flatMap(d => d.items)
  const valid = label.trim() && (action === 'name' || (picked.length && (action !== 'split' || picked.length < dish.items.length)))
  return <form className="dish-form" onSubmit={async event => {
    event.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    await onSave(action === 'split' ? picked : [...dish.items, ...picked], label)
    setBusy(false)
  }}>
    {action !== 'name' && <p>{action === 'merge' ? '勾選要合併的餐點' : '勾選要移到新餐點的食材，原餐點至少保留一項。'}</p>}
    {choices.map(d => {
      const id = d.items[0].id
      return <label key={id} className="dish-choice">
        <input type="checkbox" checked={selected.includes(id)} onChange={e =>
          setSelected(e.target.checked ? [...selected, id] : selected.filter(n => n !== id))} />
        <span className="grow">{d.name}</span><span>{r0(sumMacros(d.items).kcal)} kcal</span>
      </label>
    })}
    <label className="field">餐點名稱<input value={label} onChange={e => setLabel(e.target.value)} /></label>
    <div className="dish-controls">
      <button type="button" className="btn small" onClick={onCancel}>取消</button>
      <button type="submit" disabled={!valid || busy} className="btn primary small">
        {action === 'name' ? '儲存名稱' : action === 'merge' ? '確認合併' : '確認拆分'}
      </button>
    </div>
  </form>
}
