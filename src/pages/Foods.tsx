import { useRef, useState } from 'react'
import { NumInput } from '../components'
import { db, type Food, type MealType, type Recipe } from '../db'
import { addMeals, RECONFIRM } from '../meals'
import { r0, r1, unitOf, ymd } from '../nutrition'
import { LabelImport } from './AiImport'
import { parseMacros, parseNum, type MacroText } from './EditMeal'
import { MEAL_LABEL, MEAL_ORDER } from './Home'

type Draft = MacroText & { name: string; unit: 'g' | 'ml' }

const BLANK: Draft = { name: '', unit: 'g', kcal: '', protein: '', carbs: '', fat: '' }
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
  /** 修改會影響到的食譜數量 */
  impact?: string
  onSaved: (id: number) => void
  /** 只在食材庫新增時提供，食譜編輯裡不會誤寫日誌。 */
  onLogged?: (message: string) => void
  onCancel: () => void
  onDelete?: () => void
}) {
  const { food, foods } = props
  const [d, setD] = useState<Draft>(
    food ? { name: food.name, unit: food.unit ?? 'g', kcal: String(food.kcal), protein: String(food.protein), carbs: String(food.carbs), fat: String(food.fat) }
      : { ...BLANK, name: props.initialName ?? '' },
  )
  const [meal, setMeal] = useState<MealType | '' | null>(null)
  const [confirmed, setConfirmed] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const writing = useRef(false)
  const single = meal !== null
  const name = d.name.trim()
  const duplicate = !single && foods.some((f) => f.id !== food?.id && f.name === name)
  const per = d.unit === 'ml' ? '每 100 mL' : '每 100 g'
  const parsed = parseMacros(d)
  const invalid = FIELDS.filter(([k]) => parseNum(d[k]) === null)
  const values = parsed && parsed.protein != null && parsed.carbs != null && parsed.fat != null
    ? { name, unit: d.unit, kcal: parsed.kcal, protein: parsed.protein, carbs: parsed.carbs, fat: parsed.fat }
    : null
  // 三大營養素換算的熱量和填的熱量差太多，通常是填錯欄位或把每份當成每 100
  const macroKcal = values ? values.protein * 4 + values.carbs * 4 + values.fat * 9 : 0
  const mismatch = !single && values && values.kcal > 0 && Math.abs(macroKcal - values.kcal) > Math.max(40, values.kcal * 0.25)
  const valuesChanged = food && values && (FIELDS.some(([k]) => food[k] !== values[k]) || (food.unit ?? 'g') !== d.unit)

  function change(patch: Partial<Draft>) {
    setConfirmed('')
    setError('')
    setD({ ...d, ...patch })
  }

  async function save() {
    if (!name || duplicate || writing.current || !parsed) return
    if (single && confirmed !== ymd(new Date())) {
      setConfirmed('')
      setError('日期已變更，請重新確認今天的餐點。')
      return
    }
    writing.current = true
    setSaving(true)
    try {
      if (single) {
        if (!meal || !props.onLogged) return
        const reset = await addMeals([{ date: confirmed, meal, name, ...parsed }])
        props.onLogged(`已記入今天的${MEAL_LABEL[meal]}，可在飲食日誌查看。${reset ? RECONFIRM : ''}`)
      } else if (values) {
        if (food) {
          // 數值改過就視為已經核對，拿掉「AI 估算」的標記
          await db.foods.update(food.id, { ...values, ...(valuesChanged ? { source: undefined } : {}) })
          props.onSaved(food.id)
        } else {
          props.onSaved(await db.foods.add(values))
        }
      }
    } catch {
      setError('儲存失敗，請再試一次。')
    } finally {
      writing.current = false
      setSaving(false)
    }
  }

  return (
    <div className="food-form">
      {!food && <h3>{single ? '只記這一餐' : '新增食材'}</h3>}
      <label className="field">
        {single ? '名稱' : '名稱（生熟、乾濕不同請寫在名稱裡，例如「白飯（熟）」「燕麥（乾）」）'}
        <input value={d.name} autoFocus={!food} placeholder="例：雞胸肉（生）" onChange={(e) => change({ name: e.target.value })} />
      </label>
      {single ? (
        <>
          <label className="field" style={{ marginTop: 10 }}>
            今天的餐別
            <select value={meal} onChange={e => { setMeal(e.target.value as MealType | ''); setConfirmed('') }}>
              <option value="">請選擇餐別</option>
              {MEAL_ORDER.map(m => <option key={m} value={m}>{MEAL_LABEL[m]}</option>)}
            </select>
          </label>
          <p className="note">將直接加入今天的日誌，不會新增食材。熱量必填，其餘不知道可留空。</p>
        </>
      ) : (
        <>
          <label className="field" style={{ marginTop: 10 }}>
            計量單位
            <select value={d.unit} onChange={(e) => change({ unit: e.target.value as 'g' | 'ml' })}>
              <option value="g">公克（g）：固體、粉類</option>
              <option value="ml">毫升（mL）：包裝以每 100 mL 標示的液體</option>
            </select>
          </label>
          <p className="note">依包裝填寫{per}的數值。食材庫四欄都要填，確定沒有才填 0。</p>
        </>
      )}
      <div className="grid4">
        {FIELDS.map(([k, label]) => (
          <label className="field" key={k}>
            {label}
            <input type="number" min="0" step="any" inputMode="decimal" required={!single || k === 'kcal'}
              value={d[k]} aria-invalid={parseNum(d[k]) === null} onChange={e => change({ [k]: e.target.value })} />
          </label>
        ))}
      </div>
      {single && (
        <label className="row" style={{ minHeight: 44, marginTop: 8 }}>
          <input type="checkbox" checked={!!confirmed} onChange={e => { setConfirmed(e.target.checked ? ymd(new Date()) : ''); setError('') }} />
          以上數值是整餐的實際攝取量
        </label>
      )}
      {error && <p className="planner-error" role="alert">{error}</p>}
      {invalid.length > 0 && <p className="planner-error" role="alert">{invalid.map(([, label]) => label).join('、')} 請填有效數字，不可為負數。</p>}
      {duplicate && <p className="planner-error" role="alert">食材庫已經有「{name}」。品牌或狀態不同的話，請在名稱裡區分。</p>}
      {mismatch && (
        <p className="manual-warn" role="status" style={{ paddingLeft: 12 }}>
          三大營養素換算約 {r0(macroKcal)} kcal，和填的 {r0(values.kcal)} kcal 差距不小。請對照標示確認有沒有填錯欄位，或把「每份」當成{per}。
        </p>
      )}
      {valuesChanged && props.impact && (
        <p className="manual-warn" role="status" style={{ paddingLeft: 12 }}>
          這筆食材用在 {props.impact}，儲存後它們的營養會跟著重算；已經寫入的飲食紀錄不會變。如果是換了品牌，建議另外新增一筆，不要覆蓋。
        </p>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn grow" disabled={saving} onClick={props.onCancel}>取消</button>
        <button className="btn primary grow" disabled={saving || !name || duplicate || (single ? !meal || !confirmed || !parsed : !values)} onClick={save}>
          {single ? '加入飲食日誌' : food ? '儲存' : '新增食材'}
        </button>
      </div>
      {props.onLogged && <button className="btn block" style={{ marginTop: 8 }} disabled={saving} onClick={() => {
        setMeal(single ? null : '')
        setConfirmed('')
        setError('')
      }}>{single ? '返回新增食材' : '只記這一餐'}</button>}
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
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<number | 'new' | null>(null)
  const [msg, setMsg] = useState('')

  const uses = (f: Food) => (recipe: Recipe) => recipe.items.some(item => item.foodId === f.id)
  const usage = (f: Food) => {
    const count = recipes.filter(uses(f)).length
    return count ? `${count} 份食譜` : ''
  }

  async function remove(f: Food) {
    const impact = usage(f)
    if (impact) {
      alert(`「${f.name}」還用在 ${impact}，請先從食譜移除。`)
      return
    }
    if (!confirm(`確定刪除「${f.name}」？已經寫入的飲食紀錄不受影響。`)) return
    try {
      const removed = await db.transaction('rw', db.foods, db.recipes, db.breakfastOptions, async () => {
        if (await db.recipes.filter(uses(f)).first()) return false
        // 同步清理指向此食材的舊早餐搭配，保留其他選項和已記錄的營養快照。
        await db.breakfastOptions.filter(option => option.foodId === f.id).delete()
        await db.foods.delete(f.id)
        return true
      })
      if (!removed) return setMsg(`「${f.name}」已被食譜使用，請先從食譜移除。`)
      setOpenId(null)
      setMsg(`已刪除「${f.name}」。`)
    } catch {
      setMsg('刪除失敗，請再試一次。')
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
          <FoodForm foods={foods} initialName={query.trim()} onCancel={() => setOpenId(null)}
            onSaved={() => { setOpenId(null); setMsg('已新增食材。') }}
            onLogged={message => { setOpenId(null); setMsg(message) }} />
        </div>
      ) : (
        <button className="btn block" style={{ marginTop: 10 }} onClick={() => { setOpenId('new'); setMsg('') }}>＋ 新增食材</button>
      )}

      <ul className="list" style={{ marginTop: 10 }}>
        {list.map((f) => {
          const impact = usage(f)
          return (
            <li key={f.id} style={{ display: 'block' }}>
              {openId === f.id ? (
                <div className="food-edit">
                  <FoodForm
                    food={f}
                    foods={foods}
                    impact={impact}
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
                    {impact && ` · 用在 ${impact}`}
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
