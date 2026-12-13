import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon, MacroStats, NumInput, PageTitle, Seg } from '../components'
import { BREAKFAST_GROUPS, db, type Food, type MealType, type Recipe } from '../db'
import { goalsOn } from '../goals'
import { useFoods, useSettings } from '../hooks'
import {
  addDays, foodMacros, formatDate, r0, r1, recipeDetail, recipeMacros, sumMacros, ymd, type Macros, isCompleteDay, unitOf } from '../nutrition'
import { MEAL_LABEL, MEAL_ORDER } from './Home'
import { MealImport, type ImportedEntry } from './AiImport'
import FoodTab from './Foods'
import RecipeTab from './Recipes'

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
  const [portion, setPortion] = useState(1)
  const [name, setName] = useState('')
  const [manual, setManual] = useState<Macros>({ kcal: 0, protein: 0, carbs: 0, fat: 0 })

  const recipe = recipes.find((r) => r.id === recipeId) ?? recipes[0]
  const food = fmap.get(foodId) ?? foods[0]

  let preview: { name: string; detail?: string; recipeId?: number; m: Macros } | null = null
  if (mode === 'recipe' && recipe) {
    preview = {
      name: portion === 1 ? recipe.name : `${recipe.name}（${portion} 份）`,
      detail: recipeDetail(recipe, fmap, portion), recipeId: recipe.id, m: recipeMacros(recipe, fmap, portion),
    }
  } else if (mode === 'food' && food) {
    preview = { name: `${food.name} ${grams}${unitOf(food)}`, m: foodMacros(food, grams) }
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
          <div className="row">
            <label className="field grow">
              食譜
              <select value={recipe?.id ?? 0} onChange={(e) => setRecipeId(Number(e.target.value))}>
                {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            <label className="field" style={{ width: 96 }}>
              份量
              <select value={portion} onChange={(e) => setPortion(Number(e.target.value))}>
                {[0.5, 0.75, 1, 1.5, 2].map((p) => <option key={p} value={p}>{p} 份</option>)}
              </select>
            </label>
          </div>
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
              用量 {unitOf(food)}
              <NumInput value={grams} onChange={setGrams} />
            </label>
          </div>
        )}
        {mode === 'ai' && <MealImport foods={foods} mealLabel={MEAL_LABEL[meal]} onAdd={addImported} />}
        {preview && mode !== 'manual' && (
          <div style={{ marginTop: 10 }}>
            <MacroStats m={preview.m} />
            {preview.detail && <p className="sub" style={{ marginTop: 6 }}>{preview.detail}</p>}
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
                <NumInput className="narrow" ariaLabel="用量" value={o.grams} onChange={(n) => db.breakfastOptions.update(o.id, { grams: n })} />
                <span className="muted">{unitOf(foods.find((f) => f.id === o.foodId))}</span>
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
