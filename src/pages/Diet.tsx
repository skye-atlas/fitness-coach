import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon, MacroStats, NumInput, PageTitle, Seg } from '../components'
import { BREAKFAST_GROUPS, db, type Food, type MealLog, type MealType, type Recipe } from '../db'
import { useBreakfast } from '../breakfast'
import { goalsOn } from '../goals'
import { useBackClose } from '../back'
import { useFoods, useSettings } from '../hooks'
import {
  addDays, foodMacros, formatDate, r0, recipeDetail, recipeMacros, sumMacros, ymd, type PartialMacros, logDetail, logName, hasMacroGap, macroText, PARTIAL_RATIO, unitOf } from '../nutrition'
import { MEAL_LABEL, MEAL_ORDER } from './Home'
import { MealImport, type ImportedEntry } from './AiImport'
import EditMeal, { fmtNum, MacroInputs, parseMacros, type MacroText } from './EditMeal'
import FoodTab from './Foods'
import MealBudget from './MealBudget'
import RecipeTab, { PlanCalendar } from './Recipes'

type Tab = 'log' | 'recipes' | 'foods' | 'plan'

const NO_MACROS: MacroText = { kcal: '', protein: '', carbs: '', fat: '' }

export default function Diet({ initialDate }: { initialDate?: string }) {
  const [tab, setTab] = useState<Tab>('log')
  // 從飲食計畫按「編輯這份配方」時，切到食譜分頁並直接打開那一份
  const [editRecipeId, setEditRecipeId] = useState<number | null>(null)
  const { foods, fmap } = useFoods()
  const recipes = useLiveQuery(() => db.recipes.toArray(), []) ?? []
  return (
    <>
      <PageTitle icon="diet" title="飲食" />
      <Seg
        value={tab}
        onChange={(t) => { setTab(t); setEditRecipeId(null) }}
        options={[
          { value: 'log', label: '飲食日誌' },
          { value: 'recipes', label: '我的食譜' },
          { value: 'foods', label: '食材庫' },
          { value: 'plan', label: '飲食計畫' },
        ]}
      />
      {tab === 'log' && <LogTab foods={foods} fmap={fmap} recipes={recipes} initialDate={initialDate} />}
      {tab === 'recipes' && <RecipeTab key={editRecipeId ?? 'list'} foods={foods} fmap={fmap} recipes={recipes} initialOpenId={editRecipeId} />}
      {tab === 'foods' && <FoodTab foods={foods} recipes={recipes} />}
      {tab === 'plan' && (
        <>
          <PlanCalendar recipes={recipes} fmap={fmap} onEdit={(id) => { setEditRecipeId(id); setTab('recipes') }} />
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

function LogTab({ foods, fmap, recipes, initialDate }: Shared & { initialDate?: string }) {
  const settings = useSettings()
  const goalHistory = useLiveQuery(() => db.goalHistory.toArray(), []) ?? []
  const [adding, setAdding] = useState(false)
  useBackClose(adding, () => setAdding(false))
  const [editing, setEditing] = useState<MealLog | null>(null)
  useBackClose(editing != null, () => setEditing(null))
  const [feedback, setFeedback] = useState('')
  const [date, setDate] = useState(initialDate ?? ymd(new Date()))
  const dayLogs = useLiveQuery(() => db.mealLogs.where('date').equals(date).toArray(), [date])
  const logs = dayLogs ?? []
  // 過去的日子和當時生效的目標比，不是和今天的目標比
  const goals = goalsOn(date, goalHistory, settings)
  const pastGoal = goals.kcalGoal !== settings.kcalGoal
  const done = useLiveQuery(() => db.dayMarks.get(date), [date])?.dietDone
  const today = ymd(new Date())
  const isToday = date === today
  const breakfast = useBreakfast(today, isToday ? dayLogs : undefined)
  const [meal, setMeal] = useState<MealType>('lunch')
  const [mode, setMode] = useState<'manual' | 'recipe' | 'food' | 'ai'>('manual')
  const [recipeId, setRecipeId] = useState(0)
  const [foodId, setFoodId] = useState(0)
  const [grams, setGrams] = useState(100)
  const [portion, setPortion] = useState(1)
  const [name, setName] = useState('')
  // 手動輸入的數字用字串存：空白代表沒填，和 0 不一樣
  const [manual, setManual] = useState<MacroText>(NO_MACROS)
  // 以前記過的項目：打名稱時列出來，點一下帶入當時的數值，不用重打。
  // 來源就是飲食日誌本身（不含從食譜記的和首頁的固定早餐），同名只留最近一次。
  const pastItems = useLiveQuery(async () => {
    const all = await db.mealLogs.orderBy('date').reverse().toArray()
    const seen = new Map<string, (typeof all)[number]>()
    for (const l of all) {
      if (l.recipeId != null || l.slot != null) continue
      const key = logName(l).trim()
      if (key && !seen.has(key)) seen.set(key, l)
    }
    // 帶入時用含份量的名稱，數值才對得上
    return [...seen.values()].map((l) => ({ ...l, name: logName(l) }))
  }, []) ?? []
  const nameQuery = name.trim().toLowerCase()
  const suggestions = nameQuery
    ? pastItems.filter((l) => l.name.toLowerCase().includes(nameQuery) && l.name.trim().toLowerCase() !== nameQuery).slice(0, 5)
    : []
  // 名稱完全相同、但數值還沒填：也提示可以帶入
  const exact = nameQuery && manual.kcal === '' ? pastItems.find((l) => l.name.trim().toLowerCase() === nameQuery) : undefined
  function fillFromPast(l: MealLog) {
    setName(l.name)
    setManual({ kcal: fmtNum(l.kcal), protein: fmtNum(l.protein), carbs: fmtNum(l.carbs), fat: fmtNum(l.fat) })
  }
  const manualMacros = parseMacros(manual)

  // 排在每月早餐計畫裡的飲品配方只在早餐列出；午餐、晚餐、點心都不列
  const plannedIds = new Set((useLiveQuery(() => db.mealPlans.toArray(), []) ?? []).map((p) => p.recipeId))
  const hideBreakfastDrinks = meal !== 'breakfast'
  const recipeOptions = hideBreakfastDrinks ? recipes.filter((r) => !plannedIds.has(r.id)) : recipes
  const recipe = recipeOptions.find((r) => r.id === recipeId) ?? recipeOptions[0]
  const food = fmap.get(foodId) ?? foods[0]

  let preview: { name: string; detail?: string; recipeId?: number; m: PartialMacros } | null = null
  if (mode === 'recipe' && recipe) {
    preview = {
      name: portion === 1 ? recipe.name : `${recipe.name}（${portion} 份）`,
      detail: recipeDetail(recipe, fmap, portion), recipeId: recipe.id, m: recipeMacros(recipe, fmap, portion),
    }
  } else if (mode === 'food' && food) {
    preview = { name: `${food.name} ${grams}${unitOf(food)}`, m: foodMacros(food, grams) }
  } else if (mode === 'manual' && name.trim() && manualMacros) {
    preview = { name: name.trim(), m: manualMacros }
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
      setManual(NO_MACROS)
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
  const gaps = logs.filter(hasMacroGap).length

  async function remove(l: MealLog) {
    await db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
      await db.mealLogs.delete(l.id)
      // 整天都刪光了：「已記完」也一併取消，免得之後重新記的第一筆就被當成完整的一天
      if (!(await db.mealLogs.where('date').equals(l.date).count())) await db.dayMarks.delete(l.date)
    })
  }

  // 取消「已記完」是回到還沒回答，不是回答「沒記完」，隔天才會再詢問
  const toggleDone = () => (done ? db.dayMarks.delete(date) : db.dayMarks.put({ date, dietDone: true }))

  return (
    <>
      {editing && <EditMeal key={editing.id} log={editing} onClose={(msg) => { setEditing(null); setFeedback(msg ?? '') }} />}
      {!adding && !editing && <section className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <button className="btn small date-nav" onClick={() => setDate(addDays(date, -1))} aria-label="前一天"><Icon name="previous" size={22} /></button>
          <strong>{formatDate(date)}</strong>
          <button className="btn small date-nav" onClick={() => setDate(addDays(date, 1))} aria-label="後一天"><Icon name="next" size={22} /></button>
        </div>
        <div className="goal-summary"><strong>{r0(total.kcal)} <small>/ {goals.kcalGoal} kcal</small></strong><p>蛋白質 {r0(total.protein)} / {goals.proteinGoal} g　碳水 {r0(total.carbs)} / {goals.carbGoal} g　脂肪 {r0(total.fat)} / {goals.fatGoal} g</p></div>
        {gaps > 0 && <p className="note" style={{ marginTop: 0 }}>有 {gaps} 筆餐點的營養素沒填，合計只算已知的部分。點那一筆就能補填。</p>}
        {isToday && <MealBudget today={today} goals={goals} logs={logs} breakfast={breakfast} />}
        {pastGoal && <p className="note" style={{ marginTop: 0 }}>這是當時生效的目標，和現在的 {settings.kcalGoal} kcal 不同。</p>}
        {logs.length > 0 && (
          <div className="day-done">
            <button
              type="button" className={`btn small${done ? ' on' : ''}`} aria-pressed={!!done}
              onClick={toggleDone}
            >
              {done ? `✓ ${isToday ? '今天' : '這天'}已記完` : `標記${isToday ? '今天' : '這天'}已記完`}
            </button>
            <span className="sub">
              {done
                ? '這天會計入每週回顧和每日消耗的推算。'
                : done === false
                  ? '你標過這天沒記完，不會計入推算。補齊後再按一下即可。'
                  : total.kcal < goals.kcalGoal * PARTIAL_RATIO
                    ? '目前不到目標的六成，確定沒有漏記再按。沒確認的日子不會計入推算。'
                    : '都記完了就按一下；沒確認的日子不會計入推算。'}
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
                    <button type="button" className="log-edit" aria-label={`編輯 ${logName(l)}`} onClick={() => { setEditing(l); setFeedback('') }}>
                      <span className="grow">
                        {logName(l)}
                        <span className="sub">
                          {l.source === 'ai' && <span className="ai-tag">AI 估算</span>}
                          {hasMacroGap(l) && <span className="gap-tag">待補填</span>}
                          {l.detail ? `${logDetail(l)} · ` : ''}{macroText(l)}
                        </span>
                      </span>
                      <span className="num">{r0(l.kcal)} kcal</span>
                    </button>
                    <button className="icon-btn" aria-label={`刪除 ${logName(l)}`} onClick={() => remove(l)}><Icon name="trash" size={20} /></button>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
        {!logs.length && <p className="muted" style={{ marginTop: 10 }}>這天還沒有紀錄。</p>}
      </section>}
      {adding && <section className="card">
        <div className="row between add-head">
          <h2>新增{MEAL_LABEL[meal]}</h2>
          <button className="btn small" onClick={() => setAdding(false)}>返回日誌</button>
        </div>
        <div className="add-sub">
          <label className="add-meal">
            <span className="muted">餐別</span>
            <select className="inline-select" value={meal} onChange={(e) => setMeal(e.target.value as MealType)}>
              {MEAL_ORDER.map((m) => <option key={m} value={m}>{MEAL_LABEL[m]}</option>)}
            </select>
          </label>
          <span className="muted">{formatDate(date)}</span>
        </div>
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
            {(exact || suggestions.length > 0) && (
              <div className="past-items" role="group" aria-label="以前記過的項目">
                <span className="sub">以前記過，點一下帶入：</span>
                {(exact ? [exact, ...suggestions] : suggestions).map((l) => (
                  <button key={l.id} type="button" className="past-item" onClick={() => fillFromPast(l)}>
                    <strong>{l.name}</strong>
                    <span className="sub">{r0(l.kcal)} kcal · {macroText(l)} · {l.date.slice(5)}</span>
                  </button>
                ))}
              </div>
            )}
            <MacroInputs value={manual} onChange={setManual} />
            {name.trim() !== '' && manual.kcal.trim() === '' && (
              <p className="note">請填熱量才能加入。真的是 0 kcal（例如黑咖啡、無糖茶）就填 0；不確定的話，可以改用「AI 匯入」估算。</p>
            )}
          </>
        )}
        {mode === 'recipe' && (
          <div className="row">
            <label className="field grow">
              食譜
              <select value={recipe?.id ?? 0} disabled={!recipeOptions.length} onChange={(e) => setRecipeId(Number(e.target.value))}>
                {!recipeOptions.length && <option value={0}>沒有可選的食譜</option>}
                {recipeOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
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
        {mode === 'recipe' && hideBreakfastDrinks && (
          <p className="note">
            {recipeOptions.length
              ? '每月早餐飲品的配方只會出現在早餐。'
              : `還沒有適合${MEAL_LABEL[meal]}的食譜。每月早餐飲品的配方只會出現在早餐；可以到「我的食譜」新增，或改用其他方式記錄。`}
          </p>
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
            <MacroStats m={sumMacros([preview.m])} />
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
