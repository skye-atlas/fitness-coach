import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import IngredientField from './IngredientField'
import { Icon, MacroStats } from '../components'
import { db, type Food, type Recipe } from '../db'
import { foodMacros, r0, r1, recipeDetail, recipeMacros, unitOf } from '../nutrition'
import FoodTab, { FoodPicker } from './Foods'
import RecipeImport from './RecipeImport'
import { useBackClose } from '../back'

interface Shared {
  foods: Food[]
  fmap: Map<number, Food>
  recipes: Recipe[]
}

function RecipeRow({ recipe, fmap, onOpen }: { recipe: Recipe; fmap: Map<number, Food>; onOpen: () => void }) {
  const m = recipeMacros(recipe, fmap)
  return (
    <button className="card recipe-row" onClick={onOpen}>
      <span className="row between">
        <strong>{recipe.name}</strong>
        <span className="num">{r0(m.kcal)} kcal</span>
      </span>
      <span className="sub">蛋白質 {r1(m.protein)} g · 碳水 {r1(m.carbs)} g · 脂肪 {r1(m.fat)} g</span>
      <span className="muted">{recipeDetail(recipe, fmap) || '尚未加入食材'}{recipe.notes && ' · 有做法'}</span>
    </button>
  )
}

export default function RecipeTab({ foods, fmap, recipes, initialOpenId }: Shared & { initialOpenId?: number | null }) {
  const plans = useLiveQuery(() => db.mealPlans.toArray(), []) ?? []
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<number | null>(initialOpenId ?? null)
  const [importing, setImporting] = useState(false)
  const [library, setLibrary] = useState(false)
  useBackClose(library, () => setLibrary(false))

  async function create() {
    setSearch('')
    const id = await db.recipes.add({ name: '新食譜', items: [] })
    setOpenId(id)
  }

  const planned = new Set(plans.map((p) => p.recipeId))
  const q = search.trim().toLowerCase()
  // 搜尋時不分組，名稱或食材符合都列出來
  const matches = q
    ? recipes.filter((r) => r.name.toLowerCase().includes(q) || r.items.some((it) => fmap.get(it.foodId)?.name.toLowerCase().includes(q)))
    : recipes.filter((r) => !planned.has(r.id))
  const opened = recipes.find((r) => r.id === openId)

  if (library) return <>
    <div className="row between library-heading">
      <h2>食材庫</h2>
      <button className="btn small" onClick={() => setLibrary(false)}>返回食譜</button>
    </div>
    <FoodTab foods={foods} recipes={recipes} />
  </>

  if (opened) {
    return <RecipeEditor recipe={opened} foods={foods} fmap={fmap} plannedIds={[...planned]} onClose={() => setOpenId(null)} />
  }

  if (importing) {
    return <>
      <RecipeImport foods={foods} onCancel={() => setImporting(false)} onDone={(id) => { setImporting(false); setOpenId(id) }} />
      <button type="button" className="food-entry" onClick={() => { setImporting(false); void create() }}>手動建立空白食譜</button>
    </>
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn primary grow" onClick={() => setImporting(true)}>＋ 新增食譜</button>
        <button className="btn grow" onClick={() => setLibrary(true)}>管理食材</button>
      </div>
      <input type="search" aria-label="搜尋食譜" placeholder="搜尋食譜名稱或食材" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 12 }} />

      {!q && planned.size > 0 && <PlanCluster recipes={recipes.filter((r) => planned.has(r.id))} fmap={fmap} onOpen={setOpenId} />}

      {!q && planned.size > 0 && matches.length > 0 && <h3 style={{ margin: '4px 2px 8px' }}>其他食譜</h3>}
      {matches.map((r) => <RecipeRow key={r.id} recipe={r} fmap={fmap} onOpen={() => setOpenId(r.id)} />)}
      {q && !matches.length && <p className="muted">沒有符合的食譜。</p>}
      {!q && !matches.length && planned.size > 0 && <p className="note">其他食譜會列在這裡。上面的每月計畫配方收在同一張卡片裡。</p>}
    </>
  )
}

/**
 * 已排進「每月計畫」的食譜收成一張卡片：這些配方彼此很像、數量又多，逐筆列出會淹沒其他食譜。
 * 這裡只列食譜本身；哪一天對應哪一份，在「飲食計畫」分頁的月曆看和改。
 */
function PlanCluster({ recipes, fmap, onOpen }: { recipes: Recipe[]; fmap: Map<number, Food>; onOpen: (id: number) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="card plan-cluster" style={open ? { borderColor: 'var(--accent)' } : undefined}>
      <button type="button" className="plan-cluster-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">
          <strong>每月早餐飲品的配方</strong>
          <span className="sub">{recipes.length} 份，點開看全部</span>
        </span>
        <span className="lib-chevron" aria-hidden="true">›</span>
      </button>
      {open && (
        <>
          <ul className="list" style={{ marginTop: 10 }}>
            {recipes.map((r) => {
              const m = recipeMacros(r, fmap)
              return (
                <li key={r.id} style={{ display: 'block' }}>
                  <button type="button" className="food-row" onClick={() => onOpen(r.id)}>
                    <span className="row between">
                      <strong>{r.name}</strong>
                      <span className="num">{r0(m.kcal)} kcal</span>
                    </span>
                    <span className="sub">蛋白質 {r1(m.protein)} g · 碳水 {r1(m.carbs)} g · 脂肪 {r1(m.fat)} g</span>
                    <span className="sub">{recipeDetail(r, fmap)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="note">哪一天喝哪一份，在「飲食計畫」分頁的月曆看和調整。</p>
        </>
      )}
    </section>
  )
}

/**
 * 飲食計畫的月曆：每月幾號對應哪一份配方。點日期看當天的配方，要換才打開食譜選單。
 */
export function PlanCalendar({ recipes, fmap, onEdit }: { recipes: Recipe[]; fmap: Map<number, Food>; onEdit: (id: number) => void }) {
  const plans = useLiveQuery(() => db.mealPlans.toArray(), []) ?? []
  const today = new Date().getDate()
  const [day, setDay] = useState(today)
  const [changing, setChanging] = useState(false)
  const byDay = new Map(plans.map((p) => [p.dayOfMonth, recipes.find((r) => r.id === p.recipeId)]))
  const selected = byDay.get(day)

  function assign(id: number) {
    if (id) void db.mealPlans.put({ dayOfMonth: day, recipeId: id })
    else void db.mealPlans.delete(day)
    setChanging(false)
  }

  return (
    <section className="card">
      <h2>每月早餐飲品計畫</h2>
      <p className="muted">依日曆日期固定對應，沒喝不會順延；當月沒有的日期自動略過。這裡是預定，實際喝了請在首頁記錄。</p>
      <div className="day-grid" role="group" aria-label="選擇日期">
        {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
          <button
            key={d}
            type="button"
            className={`day-cell${d === today ? ' today' : ''}${byDay.get(d) ? '' : ' empty'}`}
            aria-pressed={d === day}
            aria-label={`每月 ${d} 號${d === today ? '（今天）' : ''}${byDay.get(d) ? '' : '，未安排'}`}
            onClick={() => { setDay(d); setChanging(false) }}
          >
            {d}
          </button>
        ))}
      </div>
      <div className="plan-day">
        <strong>{day} 號{day === today && '（今天）'} · {selected ? selected.name : '自由選擇日'}</strong>
        {selected ? (
          <>
            <ul className="list">
              {selected.items.map((it, i) => (
                <li key={i}>
                  <span className="grow">{fmap.get(it.foodId)?.name ?? '（已刪除的食材）'}</span>
                  <span className="num">{it.grams} {unitOf(fmap.get(it.foodId))}</span>
                  <span className="num muted" style={{ width: 70, textAlign: 'right' }}>{r0(foodMacros(fmap.get(it.foodId), it.grams).kcal)} kcal</span>
                </li>
              ))}
            </ul>
            <div style={{ marginTop: 8 }}><MacroStats m={recipeMacros(selected, fmap)} /></div>
            {selected.notes && <p className="recipe-notes">{selected.notes}</p>}
          </>
        ) : (
          <p className="muted" style={{ marginTop: 6 }}>這天沒有安排配方。</p>
        )}
        {changing ? (
          <label className="field" style={{ marginTop: 10 }}>
            {day} 號改成
            <select autoFocus value={selected?.id ?? 0} onChange={(e) => assign(Number(e.target.value))}>
              <option value={0}>自由選擇日（不安排）</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        ) : (
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn grow" onClick={() => setChanging(true)}>{selected ? '更換配方' : '安排配方'}</button>
            {selected && <button className="btn grow" onClick={() => onEdit(selected.id)}>編輯這份配方</button>}
          </div>
        )}
      </div>
    </section>
  )
}

function RecipeEditor(props: { recipe: Recipe; foods: Food[]; fmap: Map<number, Food>; plannedIds: number[]; onClose: () => void }) {
  const { recipe, foods, fmap, plannedIds, onClose } = props
  useBackClose(true, onClose)
  const [picking, setPicking] = useState(false)
  const [notes, setNotes] = useState(recipe.notes ?? '')
  const [msg, setMsg] = useState('')
  const saveNotes = () => db.recipes.update(recipe.id, { notes: notes.trim() || undefined })
  // 每月計畫裡的配方做法通常都一樣，可以一次寫進全部
  const siblings = plannedIds.includes(recipe.id) ? plannedIds.filter((id) => id !== recipe.id) : []

  async function copyNotesToAll() {
    const text = notes.trim()
    if (!text || !confirm(`把這段做法寫進每月計畫的另外 ${siblings.length} 份配方？它們原本的做法會被覆蓋。`)) return
    await db.transaction('rw', db.recipes, async () => {
      await db.recipes.update(recipe.id, { notes: text })
      for (const id of siblings) await db.recipes.update(id, { notes: text })
    })
    setMsg(`已寫進 ${siblings.length + 1} 份配方。`)
  }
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
        <IngredientField label="食譜名稱" name={recipe.name} onSave={(name: string) => db.recipes.update(recipe.id, { name })} />
        <button className="btn small" onClick={onClose}>完成</button>
      </div>
      <p className="note invalid-ingredient" role="alert">食譜需有名稱，用量須大於 0。無效欄位不會儲存。</p>
      <ul className="list">
        {recipe.items.map((it, i) => {
          const f = fmap.get(it.foodId)
          return (
            <li key={i + '-' + it.foodId}>
              <span className="grow">{f?.name ?? '（已刪除的食材）'}</span>
              <IngredientField
                label={`${f?.name ?? '食材'}的用量（${unitOf(f)}）`}
                grams={it.grams}
                onSave={(grams: number) => setItems(recipe.items.map((x, j) => (j === i ? { ...x, grams } : x)))}
              />
              <span className="muted" style={{ width: 22 }}>{unitOf(f)}</span>
              <span className="num muted" style={{ width: 50, textAlign: 'right' }}>{r0(foodMacros(f, it.grams).kcal)}</span>
              <button className="icon-btn" aria-label={`移除${f?.name ?? '食材'}`} onClick={() => setItems(recipe.items.filter((_, j) => j !== i))}><Icon name="trash" size={20} /></button>
            </li>
          )
        })}
        {!recipe.items.length && <li className="muted">還沒有食材，從下面加入。</li>}
      </ul>

      {picking ? (
        <FoodPicker
          foods={foods}
          onCancel={() => setPicking(false)}
          onPick={(foodId, amount) => { void setItems([...recipe.items, { foodId, grams: amount }]); setPicking(false) }}
        />
      ) : (
        <div className="row between" style={{ margin: '10px 0' }}>
          <button className="btn small" onClick={() => setPicking(true)}>＋ 加入食材</button>
          <button className="btn small danger" onClick={remove}>刪除食譜</button>
        </div>
      )}
      <MacroStats m={recipeMacros(recipe, fmap)} />

      <label className="field" style={{ marginTop: 12 }}>
        做法與備註（選填）
        <textarea
          rows={4}
          value={notes}
          placeholder={'例：全部打成粉，加 300 mL 溫水沖泡。\n白飯以煮熟後的重量計；油另外記，沒有列在食材裡。'}
          onChange={(e) => { setNotes(e.target.value); setMsg('') }}
          onBlur={saveNotes}
        />
      </label>
      {siblings.length > 0 && notes.trim() && (
        <button className="btn small" style={{ marginTop: 8 }} onClick={copyNotesToAll}>套用到每月計畫的全部 {siblings.length + 1} 份配方</button>
      )}
      {msg && <p className="note" role="status">{msg}</p>}
      <p className="note">食譜的修改會立即儲存。已經寫入的飲食紀錄保留當時的數值，不會跟著變。</p>
    </section>
  )
}
