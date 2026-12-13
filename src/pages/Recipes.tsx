import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon, MacroStats, NumInput } from '../components'
import { db, type Food, type Recipe } from '../db'
import { foodMacros, r0, r1, recipeDetail, recipeMacros, unitOf } from '../nutrition'
import { FoodPicker } from './Foods'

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
      <span className="muted">{recipeDetail(recipe, fmap) || '尚未加入食材'}</span>
    </button>
  )
}

export default function RecipeTab({ foods, fmap, recipes }: Shared) {
  const plans = useLiveQuery(() => db.mealPlans.toArray(), []) ?? []
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<number | null>(null)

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

  if (opened) {
    return <RecipeEditor recipe={opened} foods={foods} fmap={fmap} onClose={() => setOpenId(null)} />
  }

  return (
    <>
      <button className="btn block" style={{ marginBottom: 12 }} onClick={create}>＋ 新增食譜</button>
      <input type="search" aria-label="搜尋食譜" placeholder="搜尋食譜名稱或食材" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 12 }} />

      {!q && planned.size > 0 && <PlanCluster plans={plans} recipes={recipes} fmap={fmap} onEdit={setOpenId} />}

      {!q && planned.size > 0 && matches.length > 0 && <h3 style={{ margin: '4px 2px 8px' }}>其他食譜</h3>}
      {matches.map((r) => <RecipeRow key={r.id} recipe={r} fmap={fmap} onOpen={() => setOpenId(r.id)} />)}
      {q && !matches.length && <p className="muted">沒有符合的食譜。</p>}
      {!q && !matches.length && planned.size > 0 && <p className="note">其他食譜會列在這裡。上面的每月計畫配方收在同一張卡片裡。</p>}
    </>
  )
}

/**
 * 已排進「每月計畫」的食譜收成一張卡片：這些配方彼此很像、數量又多，逐筆列出會淹沒其他食譜。
 * 展開後用月曆的方式選日期看配方。排程本身仍在「飲食計畫」分頁調整。
 */
function PlanCluster({ plans, recipes, fmap, onEdit }: {
  plans: { dayOfMonth: number; recipeId: number }[]
  recipes: Recipe[]
  fmap: Map<number, Food>
  onEdit: (id: number) => void
}) {
  const today = new Date().getDate()
  const [open, setOpen] = useState(false)
  const [day, setDay] = useState(today)
  const byDay = new Map(plans.map((p) => [p.dayOfMonth, recipes.find((r) => r.id === p.recipeId)]))
  const count = new Set(plans.map((p) => p.recipeId)).size
  const todayRecipe = byDay.get(today)
  const selected = byDay.get(day)

  return (
    <section className="card plan-cluster" style={open ? { borderColor: 'var(--accent)' } : undefined}>
      <button type="button" className="plan-cluster-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">
          <strong>每月早餐飲品計畫</strong>
          <span className="sub">{count} 份配方，依每月日期輪替</span>
          <span className="sub">
            今天（{today} 號）：{todayRecipe ? `${todayRecipe.name} · ${r0(recipeMacros(todayRecipe, fmap).kcal)} kcal` : '自由選擇日'}
          </span>
        </span>
        <span className="lib-chevron" aria-hidden="true">›</span>
      </button>
      {open && (
        <>
          <div className="day-grid" role="group" aria-label="選擇日期">
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <button
                key={d}
                type="button"
                className={`day-cell${d === today ? ' today' : ''}${byDay.get(d) ? '' : ' empty'}`}
                aria-pressed={d === day}
                aria-label={`每月 ${d} 號${d === today ? '（今天）' : ''}`}
                onClick={() => setDay(d)}
              >
                {d}
              </button>
            ))}
          </div>
          {selected ? (
            <div className="plan-day">
              <div className="row between">
                <strong>{day} 號 · {selected.name}</strong>
                <button className="btn small" onClick={() => onEdit(selected.id)}>編輯配方</button>
              </div>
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
            </div>
          ) : (
            <p className="muted" style={{ marginTop: 10 }}>{day} 號沒有安排配方（自由選擇日）。</p>
          )}
          <p className="note">哪一天對應哪份配方，在「飲食計畫」分頁調整。實際喝了之後在首頁記錄。</p>
        </>
      )}
    </section>
  )
}

function RecipeEditor(props: { recipe: Recipe; foods: Food[]; fmap: Map<number, Food>; onClose: () => void }) {
  const { recipe, foods, fmap, onClose } = props
  const [picking, setPicking] = useState(false)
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
        <button className="btn small" onClick={onClose}>完成</button>
      </div>
      <ul className="list">
        {recipe.items.map((it, i) => {
          const f = fmap.get(it.foodId)
          return (
            <li key={i}>
              <span className="grow">{f?.name ?? '（已刪除的食材）'}</span>
              <NumInput
                className="narrow"
                ariaLabel={`${f?.name ?? '食材'}的用量（${unitOf(f)}）`}
                value={it.grams}
                onChange={(n) => setItems(recipe.items.map((x, j) => (j === i ? { ...x, grams: n } : x)))}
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
      <p className="note">食譜的修改會立即儲存。已經寫入的飲食紀錄保留當時的數值，不會跟著變。</p>
    </section>
  )
}
