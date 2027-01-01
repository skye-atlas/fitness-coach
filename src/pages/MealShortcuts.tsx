import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useRef, useState } from 'react'
import { db, type MealLog, type MealType } from '../db'
import { addMeals, type NewMeal } from '../meals'
import { addDays, logName, r0, sumMacros, ymd } from '../nutrition'
import { MEAL_LABEL, MEAL_ORDER } from './Home'
import './meal-shortcuts.css'

export function MealShortcuts({ history: list, date, meal, onPick }: { history?: MealLog[]; date: string; meal: MealType; onPick: (item: MealLog) => void }) {
  const [common, setCommon] = useState(false)
  const history = useMemo(() => {
    const byName = new Map<string, { item: MealLog; count: number }>()
    for (const item of list ?? []) {
      if (item.meal !== meal || item.slot) continue
      const key = item.name.trim().toLowerCase()
      const hit = byName.get(key)
      if (hit) hit.count++
      else byName.set(key, { item, count: 1 })
    }
    return [...byName.values()]
  }, [list, meal])
  if (!history?.length) return null
  const frequent = history.filter(row => row.count > 1).sort((a, b) => b.count - a.count)
  return <details className="meal-shortcuts">
    <summary>最近吃過{frequent.length ? '與常吃餐點' : ''}</summary>
    {frequent.length > 0 && <div className="seg">
      <button type="button" className={!common ? 'on' : ''} aria-pressed={!common} onClick={() => setCommon(false)}>最近吃過</button>
      <button type="button" className={common ? 'on' : ''} aria-pressed={common} onClick={() => setCommon(true)}>常吃的{MEAL_LABEL[meal]}</button>
    </div>}
    {(common ? frequent : history).slice(0, 6).map(({ item, count }) =>
      <button key={item.id} type="button" className="meal-history-row" onClick={() => onPick(item)}>
        <span>{logName(item)} <small>{common ? count + ' 次' : item.date === addDays(date, -1) ? '昨天' : item.date.slice(5)}</small></span>
        <strong>{r0(item.kcal)} kcal ＋</strong>
      </button>)}
  </details>
}

function duplicate(logs: MealLog[], item: MealLog) {
  return logs.some(log => item.slot ? item.slot === log.slot
    : item.meal === log.meal && logName(item) === logName(log) && item.kcal === log.kcal)
}

export function CopyYesterday({ date, logs, onSaved }: { date: string; logs: MealLog[]; onSaved: (msg: string) => void }) {
  const yesterday = addDays(date, -1)
  const past = useLiveQuery(() => db.mealLogs.where('date').equals(yesterday).toArray(), [yesterday])
  const [picked, setPicked] = useState<number[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  if (!past?.length) return null
  const rows = past.filter(item => !duplicate(logs, item))
  if (!rows.length) return null
  const selected = rows.filter(item => picked.includes(item.id))
  const toggle = (items: MealLog[], checked: boolean) => {
    const ids = items.map(item => item.id)
    setPicked(prev => [...prev.filter(id => !ids.includes(id)), ...(checked ? ids : [])])
    setError('')
  }
  async function copy() {
    if (busy.current || !selected.length) return
    busy.current = true
    setSaving(true)
    try {
      await db.transaction('rw', db.dayMarks, db.mealLogs, async () => {
        const current = await db.mealLogs.where('date').equals(date).toArray()
        if (date !== ymd(new Date()) || (await db.dayMarks.get(date))?.dietDone || selected.some(item => duplicate(current, item))) {
          throw new Error('日期或飲食紀錄已變更')
        }
        const entries: NewMeal[] = selected.map(({ id: _id, ...item }) => ({ ...item, date }))
        await addMeals(entries)
      })
      setPicked([])
      onSaved(`已複製 ${selected.length} 筆到今天，請核對實際份量。`)
    } catch {
      setError('無法複製，請核對日期和今天的紀錄後重試。')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  return <details className="meal-shortcuts copy-meals">
    <summary>複製昨天的飲食</summary>
    <p className="note">勾選今天也吃了的項目。已記錄的相同餐點會略過。</p>
    <label><input type="checkbox" checked={selected.length === rows.length} onChange={e => toggle(rows, e.target.checked)} />選取整天</label>
    {MEAL_ORDER.map(meal => {
      const items = rows.filter(item => item.meal === meal)
      return !items.length ? null : <div key={meal} className="copy-group">
        <label><input type="checkbox" checked={items.every(item => picked.includes(item.id))} onChange={e => toggle(items, e.target.checked)} /><strong>整份{MEAL_LABEL[meal]}</strong></label>
        {items.map(item => <label key={item.id}>
          <input type="checkbox" checked={picked.includes(item.id)} onChange={e => toggle([item], e.target.checked)} />
          <span>{logName(item)}</span><small>{r0(item.kcal)} kcal</small>
        </label>)}
      </div>
    })}
    {error && <p role="alert">{error}</p>}
    <button className="btn primary block" type="button" disabled={!selected.length || saving} onClick={copy}>
      {selected.length ? `複製 ${selected.length} 筆到今天 · ${r0(sumMacros(selected).kcal)} kcal` : '請選取餐點'}
    </button>
  </details>
}
