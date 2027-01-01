import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon, NumInput, PageTitle, Seg } from '../components'
import { BREAKFAST_GROUPS, db, type Food, type MealLog, type MealType, type Recipe } from '../db'
import { useBreakfast } from '../breakfast'
import { goalsOn } from '../goals'
import { useBackClose } from '../back'
import { addMeals, setMealSkipped, writeDayMark, RECONFIRM, type NewMeal } from '../meals'
import { groupDishes, removeItems, undoRemoval, type Removal } from '../dishes'
import DishList from './DishList'
import { useMealDraft, type MealIntent } from '../mealDrafts'
import IngredientField from './IngredientField'
import DraftNotice from './DraftNotice'
import { useFoods, useLocalDay, useSettings } from '../hooks'
import {
  addDays, foodMacros, formatDate, r0, recipeDetail, recipeMacros, sumMacros, ymd, type PartialMacros, logName, hasMacroGap, macroText, PARTIAL_RATIO, unitOf } from '../nutrition'
import { MEAL_LABEL, MEAL_ORDER } from './Home'
import { MealImport, type ImportDraft, type ImportedEntry } from './AiImport'
import EditMeal, { MacroInputs, parseMacros, type MacroText } from './EditMeal'
import FoodTab from './Foods'
import BreakfastCard from './BreakfastCard'
import { MealShortcuts } from './MealShortcuts'
import MealBudget from './MealBudget'
import RecipeTab, { PlanCalendar } from './Recipes'
import MealPreview, { type PreviewContext } from './MealPreview'

type Tab = 'log' | 'recipes' | 'foods' | 'plan'

const NO_MACROS: MacroText = { kcal: '', protein: '', carbs: '', fat: '' }

export default function Diet({ initialDate, intent: first }: { initialDate?: string; intent?: MealIntent }) {
  const [intent, setIntent] = useState(first)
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
        onChange={(t) => { setTab(t); setIntent(undefined); setEditRecipeId(null) }}
        options={[
          { value: 'log', label: '飲食日誌' },
          { value: 'recipes', label: '我的食譜' },
          { value: 'foods', label: '食材庫' },
          { value: 'plan', label: '飲食計畫' },
        ]}
      />
      {tab === 'log' && <LogTab intent={intent} foods={foods} fmap={fmap} recipes={recipes} initialDate={initialDate} />}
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

interface LogProps extends Shared { initialDate?: string; intent?: MealIntent }

function LogTab({ initialDate, intent, ...shared }: LogProps) {
  const { day: today, refresh } = useLocalDay()
  // 開著表單跨日保留原日期，未指定日期的日誌則跟著本機時間。
  const [selected, setSelected] = useState(initialDate && initialDate < today ? initialDate : undefined)
  const [adding, setAdding] = useState<MealType | null>(intent && 'add' in intent ? intent.add : null)
  const [editId, setEditId] = useState(intent && 'editId' in intent ? intent.editId : null)
  const [formDate, setFormDate] = useState(initialDate && initialDate < today ? initialDate : today)
  const date = adding || editId != null ? formDate : selected ?? today
  const [feedback, setFeedback] = useState('')
  const [undo, setUndo] = useState<Removal>()
  const focusId = useRef<number | null>(null)
  const confirm = useRef(!!intent && 'confirm' in intent)
  const settings = useSettings()
  const goalHistory = useLiveQuery(() => db.goalHistory.toArray(), []) ?? []
  const day = useLiveQuery(async () => ({ date, rows: await db.mealLogs.where('date').equals(date).toArray() }), [date])
  const dayLogs = day?.date === date ? day.rows : undefined
  const logs = dayLogs ?? []
  const editing = logs.find((l) => l.id === editId)
  const goals = goalsOn(date, goalHistory, settings)
  const pastGoal = goals.kcalGoal !== settings.kcalGoal
  const mark = useLiveQuery(() => db.dayMarks.get(date), [date])
  const done = mark?.date === date ? mark.dietDone : undefined
  const skippedMeals = mark?.date === date ? mark.skippedMeals ?? [] : []
  const isToday = date === today
  const breakfast = useBreakfast(today, isToday ? dayLogs : undefined, skippedMeals)
  const total = sumMacros(logs)
  const gaps = logs.filter(hasMacroGap).length

  function closeEditor(msg = '') {
    focusId.current = editId
    if (formDate !== today) setSelected(formDate)
    setAdding(null)
    setEditId(null)
    setFeedback(msg)
  }
  useBackClose(adding != null || editing != null, () => closeEditor())
  useEffect(() => {
    if (editId != null || adding || !logs.length) return
    const dish = groupDishes(logs).find(d => d.items.some(i => i.id === focusId.current))
    const node = confirm.current ? document.querySelector<HTMLElement>('.day-done button')
      : document.getElementById('meal-' + dish?.items[0].id)
    if (node) {
      confirm.current = false
      focusId.current = null
      node.focus({ preventScroll: true })
      node.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
  }, [editId, adding, logs.length])
  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(() => setUndo(undefined), 12000)
    return () => clearTimeout(timer)
  }, [undo])

  function resetFeedback() {
    setUndo(undefined)
    setFeedback('')
  }

  function openMeal(meal: MealType) {
    setFormDate(date)
    setAdding(meal)
    resetFeedback()
  }

  async function remove(items: MealLog[]) {
    try {
      const undo = await removeItems(items)
      setUndo(undo)
      if (editing) closeEditor(undo.marked ? RECONFIRM : '')
      else setFeedback(undo.marked ? RECONFIRM : '')
      return true
    } catch {
      if (!editing) setFeedback('刪除失敗，請再試一次。')
      return false
    }
  }

  async function restore() {
    if (!undo) return
    try {
      await undoRemoval(undo)
      setUndo(undefined)
      setFeedback(undo.marked ? '已復原餐點與當日確認。' : '已復原餐點。')
    } catch {
      setFeedback('復原失敗，請確認日誌內容。')
    }
  }

  async function toggleDone() {
    if (date > ymd(new Date())) return
    resetFeedback()
    try {
      await db.transaction('rw', db.dayMarks, db.mealLogs, async () => {
        if (!await db.mealLogs.where('date').equals(date).count()) return
        const current = await db.dayMarks.get(date) ?? { date }
        if (done) delete current.dietDone
        else current.dietDone = true
        await writeDayMark(current)
      })
    } catch {
      setFeedback('無法更新飲食確認，請再試一次。')
    }
  }

  async function skipMeal(meal: MealType, skipped: boolean) {
    resetFeedback()
    try {
      await setMealSkipped(date, meal, skipped)
    } catch {
      setFeedback('無法更新餐次，請再試一次。')
    }
  }

  function move(delta: number) {
    const next = addDays(date, delta)
    if (next > today) return
    resetFeedback()
    setSelected(next === today ? undefined : next)
  }

  return (
    <>
      {editing && <EditMeal key={editing.id} log={editing} gapCount={gaps}
        fill={!!intent && 'editId' in intent && intent.editId === editing.id} onClose={closeEditor}
        onRemove={editing.slot || editing.dishId ? () => remove([editing]) : undefined} />}
      {!adding && !editing && <section className="card diet-journal">
        <div className="row between" style={{ marginBottom: 10 }}>
          <button className="btn small date-nav" onClick={() => move(-1)} aria-label="前一天"><Icon name="previous" size={22} /></button>
          <div className="diary-date"><strong>{formatDate(date)}</strong>{done && <span>已確認</span>}</div>
          <button className="btn small date-nav" disabled={date >= today} onClick={() => move(1)} aria-label="後一天"><Icon name="next" size={22} /></button>
        </div>
        <div className="goal-summary">
          <strong>{r0(total.kcal)} <small>/ {goals.kcalGoal} kcal</small></strong>
          <div className="log-nutrients">
            {([['protein', '蛋白質', goals.proteinGoal], ['carbs', '碳水', goals.carbGoal], ['fat', '脂肪', goals.fatGoal]] as const).map(([key, label, goal]) => {
              const missing = logs.some(l => l[key] == null)
              const any = logs.some(l => l[key] != null)
              return <div key={key}>{label} <span>{missing && !any ? '待補填' : `${missing ? '已知 ' : ''}${r0(total[key])} / ${goal} g`}</span></div>
            })}
          </div>
        </div>
        {gaps > 0 && <p className="note" style={{ marginTop: 0 }}>有 {gaps} 筆營養資料待補填，合計只算已知的部分。</p>}
        {isToday && dayLogs && <MealBudget today={today} goals={goals} logs={logs} breakfast={breakfast} onAdd={openMeal} />}
        {pastGoal && <p className="note">這是當時生效的目標，和現在的 {settings.kcalGoal} kcal 不同。</p>}
        {MEAL_ORDER.map(mt => {
          const items = logs.filter(l => l.meal === mt)
          const label = MEAL_LABEL[mt]
          const skipped = !items.length && skippedMeals.includes(mt)
          return <section key={date + mt} className="meal-section" aria-label={label}>
            <div className="meal-heading">
              <h3>{label}</h3>
              <span>{items.length ? r0(sumMacros(items).kcal) + ' kcal' : skipped ? '本餐未食用' : '尚未記錄'}</span>
              {!items.length && <button type="button" className="skip-meal" aria-pressed={skipped}
                aria-label={(skipped ? '取消' : '標記') + label + '未食用'} onClick={() => skipMeal(mt, !skipped)}>
                {skipped ? '取消' : '沒吃'}
              </button>}
              <button className="btn small" aria-label={'新增' + label} onClick={() => openMeal(mt)}>＋ 新增</button>
            </div>
            {mt === 'breakfast' && isToday && dayLogs && !skipped && <BreakfastCard compact today={today} breakfast={breakfast} refresh={refresh} dayDone={!!done} />}
            <DishList dishes={groupDishes(items)} onRemove={remove}
              onEdit={id => { setFormDate(date); setEditId(id); resetFeedback() }}
              onChange={message => { resetFeedback(); setFeedback(message) }} />
          </section>
        })}
        {!logs.length && !skippedMeals.length && <p className="muted" style={{ marginTop: 10 }}>這天還沒有紀錄。</p>}
        {logs.length > 0 && (
          <div className="day-done">
            <button
              type="button" className={`btn block${done ? ' on' : ' primary'}`} aria-pressed={!!done}
              onClick={toggleDone}
            >
              {done ? `✓ ${isToday ? '今天' : '這天'}已記完` : `標記${isToday ? '今天' : '這天'}已記完`}
            </button>
            <span className="sub">
              {done
                ? '已納入每週回顧與每日消耗推算。再按一次可取消確認。'
                : done === false
                  ? '你標過這天沒記完，不會計入推算。補齊後再按一下即可。'
                  : total.kcal < goals.kcalGoal * PARTIAL_RATIO
                    ? '目前不到目標的六成，確定沒有漏記再按。沒確認的日子不會計入推算。'
                    : '確認後將納入每週回顧與每日消耗推算。'}
            </span>
          </div>
        )}
      </section>}
      {adding && <AddMeal skippedMeals={skippedMeals} key={date + adding} date={date} meal={adding} logs={logs} goals={goals} {...shared} onMeal={setAdding} onClose={closeEditor} />}
      {undo && undo.items[0].date === date && (
        <div className="undo-meal" role="status">
          <span>已刪除{MEAL_LABEL[undo.items[0].meal]}的 {undo.items.length} 項紀錄。{undo.marked && '當日需重新確認。'}</span>
          <button className="btn small" onClick={restore}>復原刪除</button>
        </div>
      )}
      {feedback && <p className="feedback" role="status">{feedback}</p>}
    </>
  )
}

interface AddProps extends Shared, PreviewContext {
  onMeal: (meal: MealType) => void
  onClose: (message?: string) => void
}

function AddMeal({ foods, fmap, recipes, date, meal, logs, goals, skippedMeals, onMeal, onClose }: AddProps) {
  const state = useMealDraft('add:' + date + ':' + meal, {
    mode: 'ai' as 'ai' | 'history' | 'manual' | 'recipe' | 'food',
    name: '', estimated: false, manual: NO_MACROS, manualPortion: 1, recipeId: 0, foodId: 0, grams: 100, portion: 1,
    ai: { text: '', rows: [], error: '' } as ImportDraft,
  }, 'mode')
  const { draft, setDraft } = state
  const { mode, recipeId, foodId, grams, portion, name, manual, manualPortion = 1 } = draft
  const context = { date, meal, logs, goals, skippedMeals }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  function update(patch: Partial<typeof draft>) {
    setDraft((d) => ({ ...d, ...patch }))
    setError('')
  }
  // 以前記過的項目：打名稱時列出來，點一下帶入當時的數值，不用重打。
  // 來源就是飲食日誌本身（不含從食譜記的和首頁的固定早餐），同名只留最近一次。
  const history = useLiveQuery(() => db.mealLogs.where('date').belowOrEqual(date).reverse().toArray(), [date])
  const pastItems = useMemo(() => {
    const seen = new Map<string, MealLog>()
    for (const l of history ?? []) {
      if (l.recipeId != null || l.slot != null || l.dishId) continue
      const key = logName(l).trim()
      if (key && !seen.has(key)) seen.set(key, l)
    }
    return [...seen.values()]
  }, [history])
  const nameQuery = name.trim().toLowerCase()
  const suggestions = nameQuery
    ? pastItems.filter((l) => l.name.toLowerCase().includes(nameQuery) && l.name.trim().toLowerCase() !== nameQuery).slice(0, 5)
    : []
  // 名稱完全相同、但數值還沒填：也提示可以帶入
  const exact = nameQuery && manual.kcal === '' ? pastItems.find((l) => l.name.trim().toLowerCase() === nameQuery) : undefined
  function fillFromPast(l: MealLog) {
    const multiplier = l.portion ?? 1
    const perServing = (n?: number) => n == null ? '' : String(n / multiplier)
    update({
      mode: 'manual', name: l.name, estimated: l.source === 'ai', manualPortion: multiplier,
      manual: { kcal: perServing(l.kcal), protein: perServing(l.protein), carbs: perServing(l.carbs), fat: perServing(l.fat) },
    })
  }
  const manualMacros = parseMacros(manual)

  // 排在每月早餐計畫裡的飲品配方只在早餐列出；午餐、晚餐、點心都不列
  const plannedIds = new Set((useLiveQuery(() => db.mealPlans.toArray(), []) ?? []).map((p) => p.recipeId))
  const hideBreakfastDrinks = meal !== 'breakfast'
  const recipeOptions = hideBreakfastDrinks ? recipes.filter((r) => !plannedIds.has(r.id)) : recipes
  const recipe = recipeOptions.find((r) => r.id === recipeId) ?? recipeOptions[0]
  const food = fmap.get(foodId) ?? foods[0]

  let preview: { name: string; source?: 'ai'; detail?: string; recipeId?: number; portion?: number; m: PartialMacros } | null = null
  if (mode === 'recipe' && recipe) {
    // 日誌的名稱、配方克數均以一份保存。顯示時才由 logName、logDetail 換算。
    preview = {
      name: recipe.name, portion: portion === 1 ? undefined : portion,
      detail: recipeDetail(recipe, fmap), recipeId: recipe.id, m: recipeMacros(recipe, fmap, portion),
    }
  } else if (mode === 'food' && food && grams > 0) {
    preview = { name: `${food.name} ${grams}${unitOf(food)}`, m: foodMacros(food, grams) }
  } else if (mode === 'manual' && name.trim() && manualMacros) {
    const scale = (n?: number) => n == null ? undefined : n * manualPortion
    preview = {
      name: name.trim(), source: draft.estimated ? 'ai' : undefined, portion: manualPortion === 1 ? undefined : manualPortion,
      m: {
        kcal: manualMacros.kcal * manualPortion, protein: scale(manualMacros.protein),
        carbs: scale(manualMacros.carbs), fat: scale(manualMacros.fat),
      },
    }
  }

  // 預覽第一次出現時，若名稱、營養欄及加入鍵可以同時放下，讓加入鍵避開底欄。
  // 軟鍵盤已佔用視窗時交給瀏覽器維持輸入焦點，不隨每次鍵入捲動。
  const submitButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (window.scrollY > 130) document.querySelector('.add-meal-card')?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [])
  const showManual = mode === 'manual' && !!preview
  const scaled = manualPortion !== 1
  useEffect(() => {
    const button = submitButton.current
    if (!showManual || !button || (window.visualViewport?.height ?? innerHeight) < innerHeight - 80) return
    const firstField = button.closest('.add-meal-card')?.querySelector('label.field')
    const bottomNav = document.querySelector('nav.tabs')
    if (!firstField || !bottomNav) return
    const offset = button.getBoundingClientRect().bottom + 10 - bottomNav.getBoundingClientRect().top
    if (offset > 0 && firstField.getBoundingClientRect().top >= offset) {
      window.scrollBy({ top: offset, behavior: 'instant' })
    }
  }, [showManual, scaled])

  async function submit(items: NewMeal[], message: string) {
    if (busy.current || !items.length) return
    busy.current = true
    setSaving(true)
    try {
      const reset = await addMeals(items)
      state.clear()
      onClose(message + (reset ? RECONFIRM : ''))
    } catch {
      setError('記錄失敗，請檢查日期與數值後重試。')
      busy.current = false
      setSaving(false)
    }
  }

  function add() {
    if (!preview) return
    const { m, ...rest } = preview
    return submit([{ date, meal, ...rest, ...m }], MEAL_LABEL[meal] + '已加入紀錄。')
  }

  function addImported(entries: ImportedEntry[]) {
    return submit(entries.map(({ m, ...entry }) => ({ date, meal, source: 'ai', ...entry, ...m })),
      `已從 AI 回覆加入 ${new Set(entries.map(e => e.dishId)).size} 道餐點到${MEAL_LABEL[meal]}。`)
  }

  return (
    <section className="card add-meal-card">
      <div className="row between add-head">
        <h2>新增{MEAL_LABEL[meal]}</h2>
        <button className="btn small" onClick={() => onClose()}>返回日誌</button>
      </div>
      <div className="add-sub">
        <label className="add-meal">
          <span className="muted">餐別</span>
          <select className="inline-select" value={meal} onChange={(e) => onMeal(e.target.value as MealType)}>
            {MEAL_ORDER.map((m) => <option key={m} value={m}>{MEAL_LABEL[m]}</option>)}
          </select>
        </label>
        <span className="muted">{formatDate(date)}</span>
      </div>
      <Seg
        value={mode}
        onChange={(mode) => update({ mode })}
        options={[
          { value: 'ai', label: 'AI 匯入' },
          { value: 'history', label: '最近吃過' },
          { value: 'recipe', label: '從食譜' },
          { value: 'manual', label: '手動輸入' },
          { value: 'food', label: '從食材' },
        ]}
      />
      {mode === 'history' && <MealShortcuts history={history} context={context} onPick={fillFromPast}
        saving={saving} onAdd={items => submit(items, MEAL_LABEL[meal] + '已加入紀錄。')} />}
      {mode === 'manual' && (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            <label className="field grow">
              名稱
              <input value={name} placeholder="例：雞腿便當" onChange={(e) => update({ name: e.target.value })} />
            </label>
            <label className="field meal-portion">
              份量
              <select value={manualPortion} onChange={(e) => update({ manualPortion: Number(e.target.value) })}>
                {[...new Set([0.25, 0.5, 0.75, 1, 1.5, 2, 3, manualPortion])].sort((a, b) => a - b)
                  .map(p => <option key={p} value={p}>{p} 份</option>)}
              </select>
            </label>
          </div>
          {(exact || suggestions.length > 0) && (
            <div className="past-items" role="group" aria-label="以前記過的項目">
              <span className="sub">以前記過，點一下帶入：</span>
              {(exact ? [exact, ...suggestions] : suggestions).map((l) => (
                <button key={l.id} type="button" className="past-item" onClick={() => fillFromPast(l)}>
                  <strong>{logName(l)}</strong>
                  <span className="sub">{r0(l.kcal)} kcal · {macroText(l)} · {l.date.slice(5)}</span>
                </button>
              ))}
            </div>
          )}
          {draft.estimated && <p className="note">帶入上次的 AI 估算，請核對份量。</p>}
          {scaled && <p className="meal-portion-note">請填每份數值，下方自動換算為 {manualPortion} 份。</p>}
          <MacroInputs value={manual} onChange={(manual) => update({ manual, estimated: false })} />
          {name.trim() !== '' && manual.kcal.trim() === '' && (
            <p className="note">請填熱量才能加入。真的是 0 kcal（例如黑咖啡、無糖茶）就填 0；不確定的話，可以改用「AI 匯入」估算。</p>
          )}
        </>
      )}
      {mode === 'recipe' && (
        <div className="row">
          <label className="field grow">
            食譜
            <select value={recipe?.id ?? 0} disabled={!recipeOptions.length} onChange={(e) => update({ recipeId: Number(e.target.value) })}>
              {!recipeOptions.length && <option value={0}>沒有可選的食譜</option>}
              {recipeOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="field" style={{ width: 96 }}>
            份量
            <select value={portion} onChange={(e) => update({ portion: Number(e.target.value) })}>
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
            <select value={food?.id ?? 0} onChange={(e) => update({ foodId: Number(e.target.value) })}>
              {foods.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>
          <label className="field" style={{ width: 96 }}>
            用量 {unitOf(food)}
            <NumInput value={grams} onChange={(grams) => update({ grams })} />
          </label>
        </div>
      )}
      {mode === 'ai' && <MealImport context={context} foods={foods} mealLabel={MEAL_LABEL[meal]} saving={saving} value={draft.ai} onChange={(ai) => update({ ai })} onAdd={addImported} />}
      {mode === 'recipe' && recipe && <p className="note">{recipeDetail(recipe, fmap, portion)}</p>}
      {preview && <MealPreview {...context} items={[preview.m]} />}
      {error && <p role="alert" className="planner-error">{error}</p>}
      {mode !== 'ai' && mode !== 'history' && (
        <button ref={submitButton} className="btn primary block" style={{ marginTop: 12 }} disabled={!preview || saving} onClick={add}>
          加入{MEAL_LABEL[meal]}
        </button>
      )}
      <DraftNotice {...state} />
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
      <p className="note invalid-ingredient" role="alert">早餐選項需有名稱，用量須大於 0。無效欄位不會儲存。</p>
      {BREAKFAST_GROUPS.map((g) => (
        <div key={g.key}>
          <h3>{g.label}</h3>
          <ul className="list">
            {options.filter((o) => o.group === g.key).map((o) => (
              <li key={o.id} style={{ flexWrap: 'wrap' }}>
                <IngredientField label="選項名稱" name={o.name} onSave={(name: string) => db.breakfastOptions.update(o.id, { name })} />
                <select
                  className="grow"
                  aria-label="對應食材"
                  value={o.foodId}
                  onChange={(e) => db.breakfastOptions.update(o.id, { foodId: Number(e.target.value) })}
                >
                  {foods.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <IngredientField label="用量" grams={o.grams} onSave={(grams: number) => db.breakfastOptions.update(o.id, { grams })} />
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
