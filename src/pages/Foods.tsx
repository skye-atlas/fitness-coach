import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { NumInput } from '../components'
import { db, type Food, type Recipe } from '../db'
import { r0, r1, unitOf } from '../nutrition'
import { LabelImport } from './AiImport'

type Draft = Pick<Food, 'name' | 'kcal' | 'protein' | 'carbs' | 'fat'> & { unit: 'g' | 'ml' }

const BLANK: Draft = { name: '', unit: 'g', kcal: 0, protein: 0, carbs: 0, fat: 0 }
const FIELDS = [['kcal', '熱量 kcal'], ['protein', '蛋白質 g'], ['carbs', '碳水 g'], ['fat', '脂肪 g']] as const

/** 一行營養摘要，例如「389 kcal · 蛋白質 16.9 · 碳水 66.3 · 脂肪 6.9」 */
export const macroLine = (m: { kcal: number; protein: number; carbs: number; fat: number }) =>
  `${r0(m.kcal)} kcal · 蛋白質 ${r1(m.protein)} · 碳水 ${r1(m.carbs)} · 脂肪 ${r1(m.fat)}`

/**
 * 新增或修改一筆食材。先改草稿、按儲存才寫入：
 * 食材的數值一改，所有用到它的食譜都會跟著重算，不能因為滑動時誤觸就變動。
 */
export function FoodForm(props: {
  /** 要修改的食材；新增時不給 */
  food?: Food
  /** 新增時預填的名稱 */
  initialName?: string
  foods: Food[]
  /** 修改會影響到的地方，例如「3 份食譜、1 個早餐選項」 */
  impact?: string
  onSaved: (id: number) => void
  onCancel: () => void
  onDelete?: () => void
}) {
  const { food, foods } = props
  const [d, setD] = useState<Draft>(
    food ? { name: food.name, unit: food.unit ?? 'g', kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat }
      : { ...BLANK, name: props.initialName ?? '' },
  )
  const name = d.name.trim()
  const duplicate = foods.some((f) => f.id !== food?.id && f.name === name)
  const per = d.unit === 'ml' ? '每 100 mL' : '每 100 g'
  // 三大營養素換算的熱量和填的熱量差太多，通常是填錯欄位或把每份當成每 100
  const macroKcal = d.protein * 4 + d.carbs * 4 + d.fat * 9
  const mismatch = d.kcal > 0 && Math.abs(macroKcal - d.kcal) > Math.max(40, d.kcal * 0.25)
  const valuesChanged = food && (food.kcal !== d.kcal || food.protein !== d.protein || food.carbs !== d.carbs || food.fat !== d.fat || (food.unit ?? 'g') !== d.unit)

  async function save() {
    if (!name || duplicate) return
    const values = { name, unit: d.unit, kcal: d.kcal, protein: d.protein, carbs: d.carbs, fat: d.fat }
    if (food) {
      // 數值改過就視為已經核對，拿掉「AI 估算」的標記
      await db.foods.update(food.id, { ...values, ...(valuesChanged ? { source: undefined } : {}) })
      props.onSaved(food.id)
    } else {
      props.onSaved(await db.foods.add(values))
    }
  }

  return (
    <div className="food-form">
      <label className="field">
        名稱（生熟、乾濕不同請寫在名稱裡，例如「白飯（熟）」「燕麥（乾）」）
        <input value={d.name} autoFocus={!food} placeholder="例：雞胸肉（生）" onChange={(e) => setD({ ...d, name: e.target.value })} />
      </label>
      <label className="field" style={{ marginTop: 10 }}>
        計量單位
        <select value={d.unit} onChange={(e) => setD({ ...d, unit: e.target.value as 'g' | 'ml' })}>
          <option value="g">公克（g）：固體、粉類</option>
          <option value="ml">毫升（mL）：包裝以每 100 mL 標示的液體</option>
        </select>
      </label>
      <p className="note">照包裝上營養標示的基準選。標示寫每 100 mL 就選毫升，用量也以毫升填，不要自己換算成公克。</p>
      <div className="grid4">
        {FIELDS.map(([k, label]) => (
          <label className="field" key={k}>
            {label}
            <NumInput value={d[k]} onChange={(n) => setD({ ...d, [k]: n })} />
          </label>
        ))}
      </div>
      <p className="note">以上是{per}的數值。</p>
      {duplicate && <p className="planner-error" role="alert">食材庫已經有「{name}」。品牌或狀態不同的話，請在名稱裡區分。</p>}
      {mismatch && (
        <p className="manual-warn" role="status" style={{ paddingLeft: 12 }}>
          三大營養素換算約 {r0(macroKcal)} kcal，和填的 {r0(d.kcal)} kcal 差距不小。請對照標示確認有沒有填錯欄位，或把「每份」當成{per}。
        </p>
      )}
      {valuesChanged && props.impact && (
        <p className="manual-warn" role="status" style={{ paddingLeft: 12 }}>
          這筆食材用在 {props.impact}，儲存後它們的營養會跟著重算；已經寫入的飲食紀錄不會變。如果是換了品牌，建議另外新增一筆，不要覆蓋。
        </p>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn grow" onClick={props.onCancel}>取消</button>
        <button className="btn primary grow" disabled={!name || duplicate} onClick={save}>{food ? '儲存' : '新增食材'}</button>
      </div>
      {props.onDelete && <button className="btn small danger" style={{ marginTop: 10 }} onClick={props.onDelete}>刪除這筆食材</button>}
    </div>
  )
}

/**
 * 選一個食材並填用量；找不到就原地新增，不用離開目前的畫面。
 * 用在食譜編輯：先搜尋、選好、填用量，再加入。
 */
export function FoodPicker(props: { foods: Food[]; onPick: (foodId: number, amount: number) => void; onCancel: () => void }) {
  const { foods } = props
  const [q, setQ] = useState('')
  const [pickedId, setPickedId] = useState<number | null>(null)
  const [amount, setAmount] = useState(0)
  const [creating, setCreating] = useState(false)
  const picked = foods.find((f) => f.id === pickedId)
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = foods.filter((f) => words.every((w) => f.name.toLowerCase().includes(w)))

  if (creating) {
    return (
      <div className="food-picker">
        <h3>新增食材</h3>
        <FoodForm
          foods={foods}
          initialName={q.trim()}
          onCancel={() => setCreating(false)}
          onSaved={(id) => { setPickedId(id); setCreating(false) }}
        />
      </div>
    )
  }

  if (picked) {
    return (
      <div className="food-picker">
        <div className="row between">
          <strong>{picked.name}</strong>
          <button className="btn small" onClick={() => setPickedId(null)}>換一個</button>
        </div>
        <p className="sub">每 100 {unitOf(picked)}：{macroLine(picked)}</p>
        <label className="field" style={{ marginTop: 8 }}>
          用量 {unitOf(picked)}
          <NumInput value={amount} onChange={setAmount} />
        </label>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn grow" onClick={props.onCancel}>取消</button>
          <button className="btn primary grow" disabled={!(amount > 0)} onClick={() => props.onPick(picked.id, amount)}>加入食譜</button>
        </div>
      </div>
    )
  }

  return (
    <div className="food-picker">
      <input type="search" autoFocus placeholder="搜尋食材" aria-label="搜尋食材" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="list food-results">
        {matches.slice(0, 8).map((f) => (
          <li key={f.id}>
            <button type="button" className="food-row" onClick={() => setPickedId(f.id)}>
              <strong>{f.name}</strong>
              <span className="sub">每 100 {unitOf(f)}：{macroLine(f)}</span>
            </button>
          </li>
        ))}
        {matches.length > 8 && <li className="muted">還有 {matches.length - 8} 筆，輸入更多字縮小範圍。</li>}
        {!matches.length && <li className="muted">食材庫裡沒有符合的食材。</li>}
      </ul>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn grow" onClick={props.onCancel}>取消</button>
        <button className="btn grow" onClick={() => setCreating(true)}>＋ 新增{q.trim() ? `「${q.trim()}」` : '食材'}</button>
      </div>
    </div>
  )
}

/** 食材庫：平常只看不改，點開才編輯 */
export default function FoodTab({ foods, recipes }: { foods: Food[]; recipes: Recipe[] }) {
  const options = useLiveQuery(() => db.breakfastOptions.toArray(), []) ?? []
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<number | 'new' | null>(null)
  const [msg, setMsg] = useState('')

  const usage = (f: Food) => {
    const r = recipes.filter((x) => x.items.some((it) => it.foodId === f.id)).length
    const o = options.filter((x) => x.foodId === f.id).length
    return { r, o, text: [r && `${r} 份食譜`, o && `${o} 個早餐選項`].filter(Boolean).join('、') }
  }

  async function remove(f: Food) {
    const u = usage(f)
    if (u.r || u.o) {
      alert(`「${f.name}」還用在 ${u.text}，請先從那些地方移除。`)
      return
    }
    if (confirm(`確定刪除「${f.name}」？已經寫入的飲食紀錄不受影響。`)) {
      await db.foods.delete(f.id)
      setOpenId(null)
      setMsg(`已刪除「${f.name}」。`)
    }
  }

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const list = foods.filter((f) => words.every((w) => f.name.toLowerCase().includes(w)))

  return (
    <section className="card">
      <h2>食材庫</h2>
      <input type="search" aria-label="搜尋食材" placeholder="搜尋食材" value={query} onChange={(e) => setQuery(e.target.value)} />
      {msg && <p key={msg} className="feedback inline-feedback" role="status">{msg}</p>}

      {openId === 'new' ? (
        <div className="food-edit">
          <h3>新增食材</h3>
          <FoodForm foods={foods} initialName={query.trim()} onCancel={() => setOpenId(null)} onSaved={() => { setOpenId(null); setMsg('已新增食材。') }} />
        </div>
      ) : (
        <button className="btn block" style={{ marginTop: 10 }} onClick={() => { setOpenId('new'); setMsg('') }}>＋ 新增食材</button>
      )}

      <ul className="list" style={{ marginTop: 10 }}>
        {list.map((f) => {
          const u = usage(f)
          return (
            <li key={f.id} style={{ display: 'block' }}>
              {openId === f.id ? (
                <div className="food-edit">
                  <FoodForm
                    food={f}
                    foods={foods}
                    impact={u.text}
                    onCancel={() => setOpenId(null)}
                    onSaved={() => { setOpenId(null); setMsg(`已儲存「${f.name}」。`) }}
                    onDelete={() => remove(f)}
                  />
                </div>
              ) : (
                <button type="button" className="food-row" aria-label={`編輯${f.name}`} onClick={() => { setOpenId(f.id); setMsg('') }}>
                  <span className="row between">
                    <strong>{f.name}{f.source === 'ai' && <span className="ai-tag" style={{ marginLeft: 6 }}>AI 估算</span>}</strong>
                    <span className="num">{r0(f.kcal)} kcal</span>
                  </span>
                  <span className="sub">
                    每 100 {unitOf(f)} · 蛋白質 {r1(f.protein)} · 碳水 {r1(f.carbs)} · 脂肪 {r1(f.fat)}
                    {u.text && ` · 用在 ${u.text}`}
                  </span>
                </button>
              )}
            </li>
          )
        })}
        {!list.length && <li className="muted">沒有符合的食材。</li>}
      </ul>

      <LabelImport foods={foods} />
      <p className="note">
        點一下食材才會進入編輯。修改數值後，用到它的食譜會重新計算；已經寫入的飲食紀錄保留當時的數值。
        預設值是估算參考值，乳清這類產品請改成你實際包裝上的營養標示。
      </p>
    </section>
  )
}
