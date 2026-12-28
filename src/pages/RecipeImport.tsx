import { useEffect, useState } from 'react'
import { parseRecipe, RECIPE_PROMPT, type ImportedRecipeItem } from '../aiImport'
import { MacroStats } from '../components'
import { db, type Food } from '../db'
import { r0, r1, sumMacros, type Macros } from '../nutrition'
import { PromptAndPaste } from './AiImport'
import { useBackClose } from '../back'

interface Row extends ImportedRecipeItem {
  include: boolean
  /** 用量（可改），字串以便清空重打 */
  amountText: string
  /** 對應到食材庫的哪一筆；0 代表新增一筆（用 AI 估的數值） */
  foodId: number
}

/** 名稱比對時忽略空白與括號裡的補充說明，例如「蝦仁（生）」和「蝦仁」視為同一個 */
const norm = (s: string) => s.replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, '').toLowerCase()

/**
 * 從 AI 的回覆匯入一份食譜：把每樣食材對到食材庫，沒有的才用 AI 估的數值新增。
 * 食材庫已有的一律用自己的數值；AI 給的只用在新食材上，並標示為估算。
 */
export default function RecipeImport({ foods, onDone, onCancel }: { foods: Food[]; onDone: (recipeId: number) => void; onCancel: () => void }) {
  useBackClose(true, onCancel)
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState('')
  const res = parseRecipe(text)
  const recipe = res.ok ? res.value : null

  // 貼上新的回覆時重新建立清單；之後的修改只動 rows
  useEffect(() => {
    const r = parseRecipe(text)
    if (!r.ok) { setRows([]); return }
    setName(r.value.name)
    setRows(r.value.items.map((it) => {
      const match = foods.find((f) => f.name.trim() === it.name) ?? foods.find((f) => norm(f.name) === norm(it.name))
      return { ...it, include: true, amountText: String(it.amount), foodId: match?.id ?? 0 }
    }))
    // 只在貼上的文字改變時重建，食材庫變動不重建，免得蓋掉使用者的調整
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const amountOf = (r: Row) => (r.amountText.trim() !== '' && Number(r.amountText) > 0 ? Number(r.amountText) : 0)
  const per100Of = (r: Row): Macros => foods.find((f) => f.id === r.foodId) ?? r.per100
  const macrosOf = (r: Row): Macros => {
    const p = per100Of(r), k = amountOf(r) / 100
    return { kcal: p.kcal * k, protein: p.protein * k, carbs: p.carbs * k, fat: p.fat * k }
  }
  const active = rows.filter((r) => r.include && amountOf(r) > 0)
  const total = sumMacros(active.map(macrosOf))
  const newCount = active.filter((r) => !r.foodId).length
  const patch = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))

  async function save() {
    if (!active.length || !name.trim()) return
    setError('')
    try {
      const id = await db.transaction('rw', db.foods, db.recipes, async () => {
        const taken = new Set((await db.foods.toArray()).map((f) => f.name))
        const items = []
        for (const r of active) {
          let foodId = r.foodId
          if (!foodId) {
            // 選了「新增」但名稱已存在（例如刻意不用食材庫那一筆）：加上標記避免同名
            let n = r.name
            while (taken.has(n)) n += '（AI）'
            taken.add(n)
            foodId = await db.foods.add({ name: n, unit: r.unit, source: 'ai', ...r.per100 })
          }
          items.push({ foodId, grams: amountOf(r) })
        }
        return db.recipes.add({ name: name.trim(), items, notes: recipe?.notes })
      })
      onDone(id)
    } catch {
      setError('儲存失敗，請再試一次。')
    }
  }

  return (
    <section className="card" style={{ borderColor: 'var(--accent)' }}>
      <div className="row between">
        <h2 style={{ margin: 0 }}>從 AI 匯入食譜</h2>
        <button className="btn small" onClick={onCancel}>取消</button>
      </div>
      <p className="muted" style={{ marginTop: 8 }}>
        請 AI 把食譜整理成固定格式，貼回來就能一次建立食譜，不用逐樣加入食材。
      </p>
      <PromptAndPaste
        prompt={RECIPE_PROMPT}
        text={text}
        onText={setText}
        what="食譜"
        step1="複製提示詞，貼到你剛才生成食譜的那個 AI 對話裡送出（換一個新對話的話，把食譜貼在提示詞最後面）。"
      />
      {!res.ok && res.error && <p className="planner-error" role="alert">{res.error}</p>}

      {recipe && (
        <>
          <label className="field" style={{ marginTop: 12 }}>
            食譜名稱
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {recipe.servings > 1 && (
            <p className="manual-warn" role="status" style={{ paddingLeft: 12 }}>
              AI 標示這份是 {recipe.servings} 人份。下面的用量是整份的量；記錄飲食時請選對應的份量（例如吃一半就選 0.5 份）。
            </p>
          )}

          <h3>食材（{active.length} 項）</h3>
          <ul className="list import-rows">
            {rows.map((r, i) => {
              const m = macrosOf(r)
              const lib = foods.find((f) => f.id === r.foodId)
              return (
                <li key={i} className={r.include ? '' : 'off'}>
                  <div className="row">
                    <input type="checkbox" checked={r.include} aria-label={`加入${r.name}`} onChange={(e) => patch(i, { include: e.target.checked })} />
                    <strong className="grow">{r.name}</strong>
                    <input
                      className="narrow" type="number" inputMode="decimal" min="0" step="any"
                      aria-label={`${r.name}的用量`}
                      value={r.amountText}
                      onChange={(e) => patch(i, { amountText: e.target.value })}
                    />
                    <span className="muted" style={{ width: 22 }}>{(lib?.unit ?? r.unit) === 'ml' ? 'mL' : 'g'}</span>
                    <span className="num" style={{ width: 62, textAlign: 'right' }}>{r0(m.kcal)} kcal</span>
                  </div>
                  <select aria-label={`${r.name}對應的食材`} value={r.foodId} onChange={(e) => patch(i, { foodId: Number(e.target.value) })}>
                    <option value={0}>新增到食材庫（AI 估算）</option>
                    {foods.map((f) => <option key={f.id} value={f.id}>用食材庫的「{f.name}」</option>)}
                  </select>
                  <span className="sub">
                    {lib
                      ? `用你食材庫的數值：每 100 ${lib.unit === 'ml' ? 'mL' : 'g'} ${r0(lib.kcal)} kcal`
                      : `AI 估算：每 100 ${r.unit === 'ml' ? 'mL' : 'g'} ${r0(r.per100.kcal)} kcal · 蛋白質 ${r1(r.per100.protein)} · 碳水 ${r1(r.per100.carbs)} · 脂肪 ${r1(r.per100.fat)}`}
                    {!lib && r.suspect && '　⚠ 這組數值的熱量和三大營養素對不上，建議儲存後到食材庫核對'}
                  </span>
                </li>
              )
            })}
          </ul>

          <h3>整份合計</h3>
          <MacroStats m={total} />
          <p className="note">
            這是用上面每樣食材算出來的，可以和 AI 原本寫的估算對照；差很多的話，通常是某樣食材的用量或每 100 g 的數值有問題。
            {newCount > 0 && `儲存會在食材庫新增 ${newCount} 筆食材，標示為「AI 估算」，之後可以用營養標示更新。`}
          </p>
          {recipe.notes && (
            <details style={{ marginTop: 6 }}>
              <summary>做法（會一起存進食譜）</summary>
              <p className="recipe-notes">{recipe.notes}</p>
            </details>
          )}
          {error && <p className="planner-error" role="alert">{error}</p>}
          <button className="btn primary block" style={{ marginTop: 12 }} disabled={!active.length || !name.trim()} onClick={save}>
            建立食譜{newCount > 0 && `（新增 ${newCount} 筆食材）`}
          </button>
        </>
      )}
    </section>
  )
}
