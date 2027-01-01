import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { db, type Food, type MealType } from '../db'
import { newDishId, repeatDish, type Dish } from '../dishes'
import { goalsOn } from '../goals'
import { useSettings } from '../hooks'
import { addMeals, RECONFIRM } from '../meals'
import { hasMacroGap, r0, sumMacros, ymd } from '../nutrition'
import { MEAL_LABEL, MEAL_ORDER } from './Home'
import MealPreview from './MealPreview'

interface Props { dish: Dish; onDone: (message: string) => void }

/** 從指定的舊紀錄重用整道菜，複製後不屬於原本 AI 匯入的批次。 */
export function RepeatDish({ dish, today, onDone }: Props & { today: string }) {
  const [meal, setMeal] = useState<MealType>(dish.items[0].meal)
  const [factor, setFactor] = useState(1)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const [id] = useState(newDishId)
  const settings = useSettings()
  const data = useLiveQuery(async () => ({
    date: today,
    logs: await db.mealLogs.where('date').equals(today).toArray(),
    history: await db.goalHistory.toArray(),
  }), [today])
  if (data?.date !== today) return null
  const items = repeatDish(dish, today, meal, factor, id)
  return <form className="dish-form" onSubmit={async event => {
    event.preventDefault()
    if (saving.current || today !== ymd(new Date())) return
    saving.current = true
    try {
      const reset = await addMeals(items)
      onDone(`已加入今天的${MEAL_LABEL[meal]}。${reset ? RECONFIRM : ''}`)
    } catch {
      setError('無法加入，請再試一次。')
      saving.current = false
    }
  }}>
    <div className="row">
      <label className="field grow">今天的餐別
        <select value={meal} onChange={e => setMeal(e.target.value as MealType)}>
          {MEAL_ORDER.map(m => <option key={m} value={m}>{MEAL_LABEL[m]}</option>)}
        </select>
      </label>
      <label className="field grow">上次的食用份量
        <select value={factor} onChange={e => setFactor(Number(e.target.value))}>
          {[0.25, 0.5, 0.75, 1, 1.5, 2].map(n => <option key={n} value={n}>{n} 倍</option>)}
        </select>
      </label>
    </div>
    <MealPreview date={today} meal={meal} goals={goalsOn(today, data.history, settings)} logs={data.logs} items={items} />
    {error && <p role="alert">{error}</p>}
    <button className="btn primary block" type="submit">加入今天的{MEAL_LABEL[meal]}</button>
  </form>
}

/** 日誌只保存實際食用量，讓使用者確認份數和重量，不猜測整鍋原始配方。 */
export function DishRecipe({ dish, onDone }: Props) {
  const [name, setName] = useState(dish.name)
  const [servings, setServings] = useState('1')
  const [weights, setWeights] = useState(() => dish.items.map(i => i.grams ? String(i.grams * (i.portion ?? 1)) : ''))
  const [error, setError] = useState('')
  const saving = useRef(false)
  const incomplete = dish.items.filter(hasMacroGap)
  if (incomplete.length) return <p className="note">請先在食材明細補齊「{incomplete.map(i => i.name).join('、')}」的營養素，再存為食譜。</p>
  const positive = (n: string) => Number.isFinite(+n) && +n > 0
  const valid = name.trim() && positive(servings) && weights.every(positive)
  async function save() {
    if (!valid || saving.current) return
    saving.current = true
    try {
      await db.transaction('rw', db.foods, db.recipes, async () => {
        const pantry = await db.foods.toArray()
        const items = []
        for (const [index, row] of dish.items.entries()) {
          const amount = +weights[index]
          const grams = amount / Number(servings)
          const scale = (v: number) => v / amount * 100
          const values = { kcal: scale(row.kcal), protein: scale(row.protein!), carbs: scale(row.carbs!), fat: scale(row.fat!) }
          if (!Number.isFinite(grams) || grams <= 0 || !Object.values(values).every(Number.isFinite)) throw new Error()
          // 食材庫同名但數值不同時另存，避免連動修改舊食譜。
          const food = pantry.find(f => f.unit !== 'ml' && (f.name === row.name || f.name.startsWith(row.name + '（AI）')) &&
            (Object.keys(values) as (keyof typeof values)[]).every(k => Math.abs(f[k] - values[k]) < 1e-7))
          let foodId = food?.id
          if (!foodId) {
            let label = row.name
            while (pantry.some(f => f.name === label)) label += '（AI）'
            const entry: Omit<Food, 'id'> = { name: label, source: 'ai', unit: 'g', ...values }
            foodId = await db.foods.add(entry)
            pantry.push({ ...entry, id: foodId })
          }
          items.push({ foodId, grams })
        }
        await db.recipes.add({ name: name.trim(), items, notes: '依 AI 估算的實吃紀錄換算為一份。' })
      })
      onDone(`已將「${name.trim()}」存到我的食譜。`)
    } catch {
      setError('儲存失敗，請確認份數與重量。')
      saving.current = false
    }
  }
  return <form className="dish-form" onSubmit={e => { e.preventDefault(); void save() }}>
    <p className="note">以這次實吃的份量建立食譜。請確認總重量和份數，食譜會換算成一份。</p>
    <label className="field">食譜名稱<input value={name} onChange={e => setName(e.target.value)} /></label>
    {dish.items.map((r, i) => <label key={r.id} className="field">{r.name} 的實吃重量（g）
      <input type="number" inputMode="decimal" min="0" step="any" value={weights[i]}
        onChange={e => setWeights(weights.map((w, j) => j === i ? e.target.value : w))} />
    </label>)}
    <label className="field">這次吃了幾份
      <input type="number" inputMode="decimal" min="0" step="any" value={servings} onChange={e => setServings(e.target.value)} />
    </label>
    {valid && <p className="note">每份 {r0(sumMacros(dish.items).kcal / Number(servings))} kcal</p>}
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="btn primary block" disabled={!valid}>儲存食譜</button>
  </form>
}
