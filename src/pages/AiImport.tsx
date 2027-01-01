import { useMemo, useState } from 'react'
import { LABEL_PROMPT, MEAL_PROMPT, parseLabel } from '../aiImport'
import { Icon, MacroStats, NumInput } from '../components'
import { db, type Food } from '../db'
import { hasMacroGap, macroText, r0, r1 } from '../nutrition'
import MealPreview, { type PreviewContext } from './MealPreview'

import { computeDish, dishEntries, draftDishes, mealDraft, type ComputedDish, type DishDraft, type ImportedEntry, type ImportDraft } from '../importDishes'
import './ai-dishes.css'

export type { ImportedEntry, ImportDraft } from '../importDishes'

/** 複製提示詞、貼上回覆這兩步，一餐匯入與營養標示匯入共用 */
export function PromptAndPaste(props: { prompt: string; text: string; onText: (t: string) => void; what: string; step1?: string; compact?: boolean }) {
  const { prompt, text, onText, what } = props
  const done = props.step1 ? '已複製。到 AI 聊天裡貼上送出。' : '已複製。到 AI 聊天裡貼上，並附上照片。'
  const [copied, setCopied] = useState('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt)
      setCopied(done)
    } catch {
      // 部分瀏覽器（或未授權剪貼簿時）不支援上面的寫法，改用選取文字再複製的舊方法
      const ta = document.createElement('textarea')
      ta.value = prompt
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      let ok = false
      try {
        ok = document.execCommand('copy')
      } catch {
        ok = false
      }
      ta.remove()
      setCopied(ok ? done : '無法自動複製，請展開下方「查看提示詞」手動複製。')
    }
  }

  async function paste() {
    try {
      const t = await navigator.clipboard.readText()
      if (t) onText(t)
      else setCopied('剪貼簿是空的。')
    } catch {
      setCopied('瀏覽器不允許讀取剪貼簿，請在下方輸入框長按後選「貼上」。')
    }
  }

  return (
    <>
      {props.compact ? <>
        <p className="muted">將提示詞和{what}交給 AI，再貼上完整回覆。</p>
        <div className="grid2">
          <button className="btn small" onClick={copy}>複製提示詞</button>
          <button className="btn small" onClick={paste}>從剪貼簿貼上</button>
        </div>
      </> : <ol className="ai-steps">
        <li>
          <span>{props.step1 ?? `複製提示詞，貼到你慣用的 AI 聊天，並附上${what}。`}</span>
          <button className="btn small" onClick={copy}>複製提示詞</button>
        </li>
        <li>
          <span>把 AI 的回覆整段複製，貼回這裡。</span>
          <button className="btn small" onClick={paste}>從剪貼簿貼上</button>
        </li>
      </ol>}
      {copied && <p className="note" role="status">{copied}</p>}
      <details className="ai-prompt">
        <summary>查看提示詞</summary>
        <textarea readOnly value={prompt} rows={8} aria-label="提示詞內容" onFocus={(e) => e.target.select()} />
      </details>
      <textarea
        className="ai-paste"
        rows={props.compact ? 2 : 4}
        placeholder="在這裡貼上 AI 的回覆"
        aria-label="AI 的回覆"
        value={text}
        onChange={(e) => onText(e.target.value)}
      />
    </>
  )
}

const PORTIONS = [[100, '整份'], [75, '¾ 份'], [50, '½ 份'], [25, '¼ 份']] as const

function DishEditor({ dish, index, onUpdate, onRemove }: {
  dish: ComputedDish; index: number; onUpdate: (patch: Partial<DishDraft>) => void; onRemove: () => void
}) {
  const { draft, name, rows, error, kcal } = dish
  const [panel, setPanel] = useState(draft.legacy ? 'items' : '')
  const types = (['soup', 'sauce'] as const).filter(kind => rows.some(r => r.base.kind === kind))
  const summary = [
    draft.people > 1 ? `${draft.people} 人均分` : '',
    ...types.map(k => draft[k] == null ? '' : `${k === 'soup' ? '湯汁' : '醬料'} ${draft[k]}%`),
  ].filter(Boolean)
  const updateRow = (i: number, patch: Partial<DishDraft['rows'][number]>) =>
    onUpdate({ rows: draft.rows.map((row, j) => i === j ? { ...row, ...patch } : row) })

  return <section className="ai-dish" aria-label={`第 ${index + 1} 道餐點`}>
    <div className="row">
      <input aria-label="餐點名稱" value={name} onChange={e => onUpdate({ name: e.target.value })} />
      <strong className="num">{error ? '待調整' : `${r0(kcal)} kcal`}</strong>
    </div>
    <div className="ai-portions" role="group" aria-label="實際食用份量">
      {PORTIONS.map(([percent, label]) =>
        <button key={percent} aria-pressed={!draft.custom && draft.percent === percent}
          onClick={() => onUpdate({ percent, custom: false })}>{label}</button>)}
      <button aria-pressed={!!draft.custom} onClick={() => onUpdate({ custom: true })}>自訂</button>
    </div>
    {draft.custom && <label className="ai-setting">自訂份量（%）
      <NumInput value={draft.percent} onChange={percent => onUpdate({ percent })} />
    </label>}
    {!!summary.length && <p className="note">{summary.join(' · ')}</p>}
    <div className="ai-options">
      <button aria-expanded={panel === 'items'} onClick={() => setPanel(panel === 'items' ? '' : 'items')}>
        食材明細（{rows.length} 項）
      </button>
      <button aria-expanded={panel === 'options'} onClick={() => setPanel(panel === 'options' ? '' : 'options')}>
        進階設定
      </button>
    </div>
    {panel === 'options' && <div>
      <label className="ai-setting">共食人數
        <NumInput min={1} step={1} value={draft.people} onChange={people => onUpdate({ people })} />
      </label>
      {types.map(k => <label className="ai-setting" key={k}>
        {k === 'soup' ? '湯汁攝取量' : '醬料攝取量'}
        <select value={draft[k] ?? ''} onChange={e => onUpdate({ [k]: e.target.value === '' ? undefined : Number(e.target.value) })}>
          <option value="">跟著整份比例</option>
          <option value="0">{k === 'soup' ? '沒喝' : '沒吃'}</option>
          <option value="25">少量（¼）</option>
          <option value="50">一半</option>
          <option value="100">全部</option>
        </select>
      </label>)}
      <p className="note">{types.length > 0 && '湯汁或醬料可另外指定占原量的比例。'}共食時，各項再按人數均分。</p>
    </div>}
    {panel === 'items' && <div>
      <p className="note">調整原始重量，實吃份量會自動換算。</p>
      <ul className="list ai-dish-items">
        {rows.map((r, i) => <li key={i}>
          <div className="row">
            <input value={r.name} aria-label="品項名稱" onChange={e => updateRow(i, { name: e.target.value })} />
            {r.base.grams > 0 || r.grams > 0 ? <>
              <NumInput className="narrow" ariaLabel={`${r.name} 重量（g）`} value={r.grams} onChange={grams => updateRow(i, { grams })} />
              <span className="muted">g</span>
            </> : <span className="muted">無重量</span>}
            <button className="icon-btn" aria-label={`移除 ${r.name}`}
              onClick={() => rows.length > 1 ? onUpdate({ rows: draft.rows.filter((_, j) => j !== i) }) : onRemove()}>
              <Icon name="trash" size={20} />
            </button>
          </div>
          <div className="sub">{r.skip ? '本次未食用' : error ? '待調整' : <>
            {r.actual > 0 && `實吃 ${+r1(r.actual)} g · `}{r0(r.m.kcal)} kcal · {macroText(r.m)}
            {r.local && ' · 使用食材庫的數值'}
          </>}</div>
        </li>)}
      </ul>
      {rows.some(r => r.base.note) && <details className="ai-notes">
        <summary>查看估算依據</summary>
        {rows.map((r, i) => r.base.note && <p key={i}><strong>{r.name}</strong>　{r.base.note}</p>)}
      </details>}
      {rows.length > 1 && <button className="btn small danger" onClick={onRemove}>移除整道</button>}
    </div>}
    {error && <p className="planner-error" role="alert">{error}</p>}
  </section>
}

export function MealImport(props: {
  context: PreviewContext
  foods: Food[]; mealLabel: string; onAdd: (entries: ImportedEntry[]) => void
  value: ImportDraft; onChange: (draft: ImportDraft) => void; saving: boolean
}) {
  const { foods, mealLabel, value, onChange } = props
  const byName = useMemo(() => new Map(foods.map(f => [f.name, f])), [foods])
  const [showReply, setShowReply] = useState(false)
  const drafts = draftDishes(value)
  const dishes = drafts.map(d => computeDish(d, byName))
  const valid = dishes.every(d => !d.error)
  const items = dishes.flatMap(d => d.active.map(r => r.m))
  const update = (index: number, patch: Partial<DishDraft>) => onChange({
    ...value, rows: [], dishes: drafts.map((d, i) => i === index ? { ...d, ...patch } : d),
  })
  const checks = dishes.flatMap(({ name, questions, draft }, index) =>
    questions.map(question => ({ index, name, question, checked: draft.checked ?? [] })))
  const pending = checks.filter(c => !c.checked.includes(c.question)).length

  return (
    <div className="ai-import ai-meal">
      {dishes.length > 0 && <button type="button" className="home-fold-toggle ai-reply-toggle" aria-expanded={showReply}
        onClick={() => setShowReply(!showReply)}>
        <span className="grow">{showReply ? '收合 AI 回覆' : '查看或修改 AI 回覆'}</span>
      </button>}
      {(!dishes.length || showReply) && <>
        {dishes.length > 0 && <p className="note">修改原文會重新解析餐點，並重設手動調整的份量和名稱。</p>}
        <PromptAndPaste compact prompt={MEAL_PROMPT} text={value.text} onText={t => onChange(mealDraft(t))} what="餐點照片" />
      </>}
      {value.error && <p className="planner-error" role="alert">{value.error}</p>}
      {checks.length > 0 && <details className="ai-questions" open={pending > 0}>
        <summary>{pending ? `有 ${pending} 項需要確認` : `已確認 ${checks.length} 項`}</summary>
        {checks.map(({ index, name, question, checked }) => <label key={index + question}>
          <input type="checkbox" checked={checked.includes(question)}
            onChange={e => update(index, { checked: e.target.checked ? [...checked, question] : checked.filter(q => q !== question) })} />
          <span>{dishes.length > 1 && <strong>{name}　</strong>}{question}</span>
        </label>)}
      </details>}
      {dishes.length > 0 && <>
        <h3>確認實際食用份量</h3>
        {dishes.map((d, i) => <DishEditor key={i} dish={d} index={i} onUpdate={patch => update(i, patch)}
          onRemove={() => onChange({ ...value, rows: [], dishes: drafts.filter((_, j) => i !== j) })} />)}
        {items.some(hasMacroGap) && <p className="note">缺少的營養素可稍後補填。</p>}
        {valid && <MealPreview {...props.context} items={items} />}
        <button className="btn primary block" style={{ marginTop: 12 }} disabled={props.saving || !valid}
          onClick={() => props.onAdd(dishes.flatMap(dishEntries))}>
          加入{mealLabel}（{drafts[0].legacy ? `${items.length} 項` : `${dishes.length} 道`}）
        </button>
      </>}
    </div>
  )
}

/** 營養標示匯入：新增食材，或更新同名食材的每 100g 數值 */
export function LabelImport({ foods }: { foods: Food[] }) {
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [msg, setMsg] = useState('')
  const res = parseLabel(text)
  const food = res.ok ? res.value : null
  const finalName = (name || food?.name || '').trim()
  const existing = foods.find((f) => f.name === finalName)

  function load(t: string) {
    setText(t)
    setName('')
    setMsg('')
  }

  async function save() {
    if (!food || !finalName) return
    const values = { unit: food.unit, kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat }
    if (existing) await db.foods.update(existing.id, values)
    else await db.foods.add({ name: finalName, ...values })
    setMsg(existing ? `已更新「${finalName}」，用到它的食譜會自動重新計算。` : `已新增「${finalName}」。`)
    setText('')
    setName('')
  }

  return (
    <details className="ai-import ai-label">
      <summary>用 AI 讀取營養標示</summary>
      <p className="muted">拍下包裝上的營養標示，讓 AI 整理成每 100 公克（液體為每 100 毫升），再貼回來新增或更新食材。</p>
      <PromptAndPaste prompt={LABEL_PROMPT} text={text} onText={load} what="營養標示的照片" />
      {!res.ok && res.error && <p className="planner-error" role="alert">{res.error}</p>}
      {food && (
        <>
          <label className="field" style={{ marginTop: 10 }}>
            食材名稱
            <input value={name || food.name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div style={{ marginTop: 10 }}><MacroStats m={food} /></div>
          <p className="note">
            以上是每 100 {food.unit === 'ml' ? '毫升' : '公克'}的數值，請對照包裝確認。{food.unit === 'ml' && '之後這筆食材的用量也以毫升填。'}
            {existing && `食材庫已有「${existing.name}」（目前 ${r0(existing.kcal)} kcal、蛋白質 ${r1(existing.protein)} g），儲存會覆蓋它的數值。`}
          </p>
          <button className="btn primary block" disabled={!finalName} onClick={save}>
            {existing ? `更新「${existing.name}」` : '新增到食材庫'}
          </button>
        </>
      )}
      {msg && <p className="note" role="status">{msg}</p>}
    </details>
  )
}
