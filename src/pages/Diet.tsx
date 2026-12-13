import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon, MacroStats, NumInput, PageTitle, Seg } from '../components'
import { BREAKFAST_GROUPS, db, type Food, type MealType, type Recipe } from '../db'
import { goalsOn } from '../goals'
import { useFoods, useSettings } from '../hooks'
import {
  addDays, foodMacros, formatDate, r0, r1, recipeDetail, recipeMacros, sumMacros, ymd, type Macros, isCompleteDay } from '../nutrition'
import { MEAL_LABEL, MEAL_ORDER } from './Home'
import { LabelImport, MealImport, type ImportedEntry } from './AiImport'

type Tab = 'log' | 'recipes' | 'foods' | 'plan'

export default function Diet() {
  const [tab, setTab] = useState<Tab>('log')
  const { foods, fmap } = useFoods()
  const recipes = useLiveQuery(() => db.recipes.toArray(), []) ?? []
  return (
    <>
      <PageTitle icon="diet" title="飲食" />
      <Seg
        value={tab}
        onChange={setTab}
        options={[
          { value: 'log', label: '飲食日誌' },
          { value: 'recipes', label: '我的食譜' },
          { value: 'foods', label: '食材庫' },
          { value: 'plan', label: '飲食計畫' },
        ]}
      />
      {tab === 'log' && <LogTab foods={foods} fmap={fmap} recipes={recipes} />}
      {tab === 'recipes' && <RecipeTab foods={foods} fmap={fmap} recipes={recipes} />}
      {tab === 'foods' && <FoodTab foods={foods} recipes={recipes} />}
      {tab === 'plan' && (
        <>
          <PlanTab recipes={recipes} />
          <BreakfastOptions foods={foods} />
        </>
      )}
    </>
  )
}

interface Shared {
  foods: Food[]
  fmap: Map<number, Food>
  recipes: Recipe[]
}

// ── 飲食紀錄 ──────────────────────────────────────────────

function LogTab({ foods, fmap, recipes }: Shared) {
  const settings = useSettings()
  const goalHistory = useLiveQuery(() => db.goalHistory.toArray(), []) ?? []
  const [adding, setAdding] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [date, setDate] = useState(ymd(new Date()))
  const logs = useLiveQuery(() => db.mealLogs.where('date').equals(date).toArray(), [date]) ?? []
  // 過去的日子和當時生效的目標比，不是和今天的目標比
  const goals = goalsOn(date, goalHistory, settings)
  const pastGoal = goals.kcalGoal !== settings.kcalGoal
  const done = useLiveQuery(() => db.dayMarks.get(date), [date])?.dietDone
  const isToday = date === ymd(new Date())
  const [meal, setMeal] = useState<MealType>('lunch')
  const yesterday = addDays(date, -1)
  const previousMeal = useLiveQuery(
    () => db.mealLogs.where('date').equals(yesterday).filter(item => item.meal === meal).toArray(),
    [yesterday, meal],
  ) ?? []
  const [copying, setCopying] = useState(false)
  async function copyMeal() {
    if (copying || !previousMeal.length) return
    setCopying(true)
    try {
      await db.transaction('rw', db.mealLogs, () =>
        db.mealLogs.bulkAdd(previousMeal.map(({ id, slot, ...item }) => ({ ...item, date }))),
      )
      setAdding(false)
      setFeedback('已加入昨天這一餐的餐點。')
    } catch {
      setFeedback('複製失敗，請再試一次。')
    } finally {
      setCopying(false)
    }
  }
  const [mode, setMode] = useState<'manual' | 'recipe' | 'food' | 'ai'>('manual')
  const [recipeId, setRecipeId] = useState(0)
  const [foodId, setFoodId] = useState(0)
  const [grams, setGrams] = useState(100)
  const [name, setName] = useState('')
  const [manual, setManual] = useState<Macros>({ kcal: 0, protein: 0, carbs: 0, fat: 0 })

  const recipe = recipes.find((r) => r.id === recipeId) ?? recipes[0]
  const food = fmap.get(foodId) ?? foods[0]

  let preview: { name: string; detail?: string; recipeId?: number; m: Macros } | null = null
  if (mode === 'recipe' && recipe) {
    preview = { name: recipe.name, detail: recipeDetail(recipe, fmap), recipeId: recipe.id, m: recipeMacros(recipe, fmap) }
  } else if (mode === 'food' && food) {
    preview = { name: `${food.name} ${grams}g`, m: foodMacros(food, grams) }
  } else if (mode === 'manual' && name.trim()) {
    preview = { name: name.trim(), m: manual }
  }

  async function add() {
    if (!preview) return
    const { m, ...rest } = preview
    try {
      await db.mealLogs.add({ date, meal, ...rest, ...m })
      setAdding(false)
      setFeedback(`${MEAL_LABEL[meal]}已加入紀錄。`)
    } catch {
      setFeedback('記錄失敗，請再試一次。')
      return
    }
    if (mode === 'manual') {
      setName('')
      setManual({ kcal: 0, protein: 0, carbs: 0, fat: 0 })
    }
  }

  // 從 AI 回覆匯入：每一項各存一筆，標記來源為估算值
  async function addImported(entries: ImportedEntry[]) {
    try {
      await db.mealLogs.bulkAdd(entries.map((e) => ({ date, meal, source: 'ai' as const, name: e.name, detail: e.detail, ...e.m })))
      setAdding(false)
      setFeedback(`已從 AI 回覆加入 ${entries.length} 項到${MEAL_LABEL[meal]}。`)
    } catch {
      setFeedback('記錄失敗，請再試一次。')
    }
  }

  const total = sumMacros(logs)

  return (
    <>
      {!adding && <section className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <button className="btn small date-nav" onClick={() => setDate(addDays(date, -1))} aria-label="前一天"><Icon name="previous" size={22} /></button>
          <strong>{formatDate(date)}</strong>
          <button className="btn small date-nav" onClick={() => setDate(addDays(date, 1))} aria-label="後一天"><Icon name="next" size={22} /></button>
        </div>
        <div className="goal-summary"><strong>{r0(total.kcal)} <small>/ {goals.kcalGoal} kcal</small></strong><p>蛋白質 {r0(total.protein)} / {goals.proteinGoal} g　碳水 {r0(total.carbs)} / {goals.carbGoal} g　脂肪 {r0(total.fat)} / {goals.fatGoal} g</p></div>
        {pastGoal && <p className="note" style={{ marginTop: 0 }}>這是當時生效的目標，和現在的 {settings.kcalGoal} kcal 不同。</p>}
        {logs.length > 0 && (
          <div className="day-done">
            <button
              type="button" className={`btn small${done ? ' on' : ''}`} aria-pressed={!!done}
              onClick={() => db.dayMarks.put({ date, dietDone: !done })}
            >
              {done ? `✓ ${isToday ? '今天' : '這天'}已記完` : `標記${isToday ? '今天' : '這天'}已記完`}
            </button>
            <span className="sub">
              {done
                ? '這天會計入每日消耗的推算。'
                : isCompleteDay(total.kcal, undefined, goals.kcalGoal)
                  ? '三餐都記了就按一下，推算每日消耗時會更準。'
                  : '目前不到目標的六成，沒標記的話這天不會計入推算。'}
            </span>
          </div>
        )}
        {MEAL_ORDER.map((mt) => {
          const items = logs.filter((l) => l.meal === mt)

          return (
            <div key={mt}>
              <div className="meal-heading"><h3>{MEAL_LABEL[mt]}</h3><span>{items.length ? r0(sumMacros(items).kcal) + " kcal" : "尚未記錄"}</span><button className="btn small" onClick={() => { setMeal(mt); setAdding(true); setFeedback('') }}>新增{MEAL_LABEL[mt]}</button></div>
              <ul className="list">
                {items.map((l) => (
                  <li key={l.id}>
                    <div className="grow">
                      {l.name}
                      <div className="sub">
                        {l.source === 'ai' && <span className="ai-tag">AI 估算</span>}
                        {l.detail ? `${l.detail} · ` : ''}蛋白質 {r1(l.protein)}g · 碳水 {r1(l.carbs)}g · 脂肪 {r1(l.fat)}g
                      </div>
                    </div>
                    <span className="num">{r0(l.kcal)} kcal</span>
                    <button className="icon-btn" aria-label={`刪除 ${l.name}`} onClick={() => db.mealLogs.delete(l.id)}><Icon name="trash" size={20} /></button>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
        {!logs.length && <p className="muted" style={{ marginTop: 10 }}>這天還沒有紀錄。</p>}
      </section>}
      {adding && <section className="card">
        <button className="btn small" onClick={() => setAdding(false)}>返回日誌</button><h2>新增{MEAL_LABEL[meal]} · {date}</h2>
        <label className="field" style={{ marginBottom: 10 }}>
          餐別
          <select value={meal} onChange={(e) => setMeal(e.target.value as MealType)}>
            {MEAL_ORDER.map((m) => <option key={m} value={m}>{MEAL_LABEL[m]}</option>)}
          </select>
        </label>
        {previousMeal.length > 0 && <button className="btn block" disabled={copying} onClick={copyMeal}>複製昨天的{MEAL_LABEL[meal]}（{previousMeal.length} 項）</button>}
        <Seg
          value={mode}
          onChange={setMode}
          options={[
            { value: 'manual', label: '手動輸入' },
            { value: 'recipe', label: '從食譜' },
            { value: 'food', label: '從食材' },
            { value: 'ai', label: 'AI 匯入' },
          ]}
        />
        {mode === 'manual' && (
          <>
            <label className="field" style={{ marginBottom: 10 }}>
              名稱
              <input value={name} placeholder="例：糙米飯、雞胸肉、蔬菜" onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="grid4">
              {(
                [['kcal', '熱量 kcal'], ['protein', '蛋白質 g'], ['carbs', '碳水 g'], ['fat', '脂肪 g']] as const
              ).map(([k, label]) => (
                <label className="field" key={k}>
                  {label}
                  <NumInput value={manual[k]} onChange={(n) => setManual({ ...manual, [k]: n })} />
                </label>
              ))}
            </div>
          </>
        )}
        {mode === 'recipe' && (
          <label className="field">
            食譜
            <select value={recipe?.id ?? 0} onChange={(e) => setRecipeId(Number(e.target.value))}>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        )}
        {mode === 'food' && (
          <div className="row">
            <label className="field grow">
              食材
              <select value={food?.id ?? 0} onChange={(e) => setFoodId(Number(e.target.value))}>
                {foods.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </label>
            <label className="field" style={{ width: 96 }}>
              重量 g
              <NumInput value={grams} onChange={setGrams} />
            </label>
          </div>
        )}
        {mode === 'ai' && <MealImport foods={foods} mealLabel={MEAL_LABEL[meal]} onAdd={addImported} />}
        {preview && mode !== 'manual' && (
          <div style={{ marginTop: 10 }}>
            <MacroStats m={preview.m} />
          </div>
        )}
        {mode !== 'ai' && (
          <button className="btn primary block" style={{ marginTop: 12 }} disabled={!preview} onClick={add}>
            加入{MEAL_LABEL[meal]}
          </button>
        )}
      </section>}
      {feedback && <p className="feedback" role="status">{feedback}</p>}
    </>
  )
}

// ── 食譜與配方計算器 ──────────────────────────────────────

function RecipeTab({ foods, fmap, recipes }: Shared) {
  const [search,setSearch] = useState('')
  const [openId, setOpenId] = useState<number | null>(null)

  async function create() {
    setSearch('')
    const id = await db.recipes.add({ name: '新食譜', items: [] })
    setOpenId(id)
  }

  return (
    <>
      <button className="btn block" style={{ marginBottom: 12 }} onClick={create}>＋ 新增食譜</button>
      <input type="search" aria-label="搜尋食譜" placeholder="搜尋食譜" value={search} onChange={e => setSearch(e.target.value)} />
      {recipes.filter(r => r.id === openId || r.name.includes(search.trim())).map((r) =>
        r.id === openId ? (
          <RecipeEditor key={r.id} recipe={r} foods={foods} fmap={fmap} onClose={() => setOpenId(null)} />
        ) : (
          <button key={r.id} className="card row between" style={{ width: '100%', textAlign: 'left' }} onClick={() => setOpenId(r.id)}>
            <div className="grow">
              <strong>{r.name}</strong>
              <div className="muted">{recipeDetail(r, fmap) || '尚未加入食材'}</div>
            </div>
            <span className="num">{r0(recipeMacros(r, fmap).kcal)} kcal</span>
          </button>
        ),
      )}
    </>
  )
}

function RecipeEditor(props: { recipe: Recipe; foods: Food[]; fmap: Map<number, Food>; onClose: () => void }) {
  const { recipe, foods, fmap, onClose } = props
  const setItems = (items: Recipe['items']) => db.recipes.update(recipe.id, { items })

  async function remove() {
    if (!confirm(`確定刪除「${recipe.name}」？已寫入的飲食紀錄不受影響。`)) return
    await db.transaction('rw', db.recipes, db.mealPlans, async () => {
      await db.mealPlans.filter((p) => p.recipeId === recipe.id).delete()
      await db.recipes.delete(recipe.id)
    })
    onClose()
  }

  return (
    <section className="card" style={{ borderColor: 'var(--accent)' }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <input value={recipe.name} aria-label="食譜名稱" onChange={(e) => db.recipes.update(recipe.id, { name: e.target.value })} />
        <button className="btn small" onClick={onClose}>收合</button>
      </div>
      <ul className="list">
        {recipe.items.map((it, i) => (
          <li key={i}>
            <select
              className="grow"
              value={it.foodId}
              aria-label="食材"
              onChange={(e) => setItems(recipe.items.map((x, j) => (j === i ? { ...x, foodId: Number(e.target.value) } : x)))}
            >
              {!fmap.has(it.foodId) && <option value={it.foodId}>（已刪除的食材）</option>}
              {foods.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <NumInput
              className="narrow"
              ariaLabel="重量（g）"
              value={it.grams}
              onChange={(n) => setItems(recipe.items.map((x, j) => (j === i ? { ...x, grams: n } : x)))}
            />
            <span className="muted">g</span>
            <span className="num muted" style={{ width: 62, textAlign: 'right' }}>
              {r1(foodMacros(fmap.get(it.foodId), it.grams).kcal)}
            </span>
            <button className="icon-btn" aria-label="移除食材" onClick={() => setItems(recipe.items.filter((_, j) => j !== i))}><Icon name="trash" size={20} /></button>
          </li>
        ))}
      </ul>
      <div className="row between" style={{ margin: '10px 0' }}>
        <button
          className="btn small"
          disabled={!foods.length}
          onClick={() => setItems([...recipe.items, { foodId: foods[0].id, grams: 10 }])}
        >
          ＋ 加入食材
        </button>
        <button className="btn small danger" onClick={remove}>刪除食譜</button>
      </div>
      <MacroStats m={recipeMacros(recipe, fmap)} />
    </section>
  )
}

// ── 食材資料庫 ────────────────────────────────────────────

function FoodTab({ foods, recipes }: { foods: Food[]; recipes: Recipe[] }) {
  const [query,setQuery] = useState('')
  async function remove(f: Food) {
    const used = recipes.filter((r) => r.items.some((it) => it.foodId === f.id))
    if (used.length) {
      alert(`「${f.name}」仍被 ${used.length} 份食譜使用，請先從食譜中移除。`)
      return
    }
    if (await db.breakfastOptions.filter((o) => o.foodId === f.id).count()) {
      alert(`「${f.name}」仍被固定早餐選項使用，請先到「排程」移除該選項。`)
      return
    }
    if (confirm(`確定刪除「${f.name}」？`)) await db.foods.delete(f.id)
  }
  return (
    <section className="card">
      <h2>食材庫（每 100g）</h2><input type="search" aria-label="搜尋食材" placeholder="搜尋食材" value={query} onChange={e => setQuery(e.target.value)} />
      <table className="foods">
        <thead>
          <tr>
            <th>名稱</th><th>kcal</th><th>蛋白</th><th>碳水</th><th>脂肪</th><th />
          </tr>
        </thead>
        <tbody>
          {foods.filter(f => f.name.includes(query.trim())).map((f) => (
            <tr key={f.id}>
              <td className="food-name">
                <input value={f.name} aria-label="食材名稱" onChange={(e) => db.foods.update(f.id, { name: e.target.value })} />
              </td>
              {(['kcal', 'protein', 'carbs', 'fat'] as const).map((k) => (
                <td key={k} data-label={{ kcal: 'kcal', protein: '蛋白', carbs: '碳水', fat: '脂肪' }[k]}>
                  <NumInput value={f[k]} ariaLabel={`${f.name} ${k}`} onChange={(n) => db.foods.update(f.id, { [k]: n })} />
                </td>
              ))}
              <td className="food-del"><button className="icon-btn" aria-label={`刪除 ${f.name}`} onClick={() => remove(f)}><Icon name="trash" size={20} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        className="btn small"
        style={{ marginTop: 10 }}
        onClick={() => db.foods.add({ name: '新食材', kcal: 0, protein: 0, carbs: 0, fat: 0 })}
      >
        ＋ 新增食材
      </button>
      <LabelImport foods={foods} />
      <p className="note">
        修改食材後，所有使用它的食譜會自動重新計算；已經寫入的飲食紀錄保留當時的數值，不會被回溯修改。
        預設值為估算參考值，乳清請改成你實際產品的營養標示。
      </p>
    </section>
  )
}

// ── 每月固定排程 ──────────────────────────────────────────

function PlanTab({ recipes }: { recipes: Recipe[] }) {
  const plans = useLiveQuery(() => db.mealPlans.toArray(), []) ?? []
  const byDay = new Map(plans.map((p) => [p.dayOfMonth, p.recipeId]))
  const today = new Date().getDate()
  return (
    <section className="card">
      <h2>每月早餐飲品計畫</h2><p className="note">這裡安排預定飲品，實際飲用後請在首頁記錄。</p>
      <p className="muted">依日曆日期固定對應，沒喝不會順延；當月沒有的日期自動略過。</p>
      <ul className="list">
        {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
          <li key={d}>
            <span className="num" style={{ width: 44 }}>
              {d} 號{d === today && <span className="pill" style={{ marginLeft: 4 }}>今</span>}
            </span>
            <select
              className="grow"
              aria-label={`每月 ${d} 號的食譜`}
              value={byDay.get(d) ?? 0}
              onChange={(e) => {
                const id = Number(e.target.value)
                if (id) db.mealPlans.put({ dayOfMonth: d, recipeId: id })
                else db.mealPlans.delete(d)
              }}
            >
              <option value={0}>自由選擇日</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ── 固定早餐的搭配選項 ────────────────────────────────────

function BreakfastOptions({ foods }: { foods: Food[] }) {
  const options = useLiveQuery(() => db.breakfastOptions.toArray(), []) ?? []
  return (
    <section className="card">
      <h2>固定早餐搭配選項</h2>
      <p className="muted">首頁的早餐卡片會列出這些選項，每一類當天擇一。某一類清空後就不會出現在早餐裡。</p>
      {BREAKFAST_GROUPS.map((g) => (
        <div key={g.key}>
          <h3>{g.label}</h3>
          <ul className="list">
            {options.filter((o) => o.group === g.key).map((o) => (
              <li key={o.id} style={{ flexWrap: 'wrap' }}>
                <input
                  style={{ flex: '1 1 100%' }}
                  value={o.name}
                  aria-label="選項名稱"
                  onChange={(e) => db.breakfastOptions.update(o.id, { name: e.target.value })}
                />
                <select
                  className="grow"
                  aria-label="對應食材"
                  value={o.foodId}
                  onChange={(e) => db.breakfastOptions.update(o.id, { foodId: Number(e.target.value) })}
                >
                  {foods.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <NumInput className="narrow" ariaLabel="重量（g）" value={o.grams} onChange={(n) => db.breakfastOptions.update(o.id, { grams: n })} />
                <span className="muted">g</span>
                <button className="icon-btn" aria-label={`刪除 ${o.name}`} onClick={() => db.breakfastOptions.delete(o.id)}>
                  <Icon name="trash" size={20} />
                </button>
              </li>
            ))}
          </ul>
          <button
            className="btn small"
            disabled={!foods.length}
            onClick={() => db.breakfastOptions.add({ group: g.key, name: '新選項', foodId: foods[0].id, grams: 100 })}
          >
            ＋ 新增{g.label}選項
          </button>
        </div>
      ))}
      <p className="note">找不到想要的食材時，先到「食材」分頁新增，再回來這裡選。</p>
    </section>
  )
}
