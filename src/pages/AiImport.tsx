import { useEffect, useId, useMemo, useState } from 'react'
import { LABEL_PROMPT, MEAL_PROMPT, parseLabel } from '../aiImport'
import { Icon, MacroStats, NumInput } from '../components'
import { db, type Food } from '../db'
import { macroText, r0, r1, sumMacros } from '../nutrition'
import MealPreview, { type PreviewContext } from './MealPreview'

import { computeDish, dishEntries, draftDishes, mealDraft, type ComputedDish, type DishDraft, type ImportedEntry, type ImportDraft } from '../importDishes'
import './ai-dishes.css'

export type { ImportedEntry, ImportDraft } from '../importDishes'

/** 複製提示詞、貼上回覆這兩步，一餐匯入與營養標示匯入共用 */
export function PromptAndPaste(props: { prompt: string; text: string; onText: (t: string) => void; what: string; step1?: string; compact?: boolean }) {
  const { prompt, text, onText, what } = props
  const [feedback, setFeedback] = useState<{ copy?: string; paste?: string }>()

  useEffect(() => {
    if (!props.compact || !feedback) return
    const timer = window.setTimeout(() => setFeedback(undefined), 3000)
    return () => window.clearTimeout(timer)
  }, [props.compact, feedback])

  async function copy() {
    let ok = false
    try {
      await navigator.clipboard.writeText(prompt)
      ok = true
    } catch {
      // 部分瀏覽器（或未授權剪貼簿時）不支援上面的寫法，改用選取文字再複製的舊方法
      const active = document.activeElement
      const ta = document.createElement('textarea')
      ta.value = prompt
      ta.readOnly = true
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
      document.body.appendChild(ta)
      ta.select()
      try {
        ok = document.execCommand('copy')
      } catch {
        ok = false
      }
      ta.remove()
      if (active instanceof HTMLElement) active.focus({ preventScroll: true })
    }
    const done = props.step1 ? '已複製。到 AI 聊天裡貼上送出。' : '已複製。到 AI 聊天裡貼上，並附上照片。'
    if (props.compact) setFeedback({ copy: ok ? '✓ 已複製' : '請展開手動複製' })
    else setFeedback({ copy: ok ? done : '無法自動複製，請展開提示詞手動複製。' })
  }

  async function paste() {
    try {
      const t = await navigator.clipboard.readText()
      if (t) {
        setFeedback(undefined)
        onText(t)
      } else setFeedback({ paste: '剪貼簿是空的。' })
    } catch {
      setFeedback({ paste: props.compact ? '無法讀取剪貼簿，請手動貼上' : '無法讀取剪貼簿，請在輸入框長按後選「貼上」。' })
    }
  }

  const promptBox = <textarea readOnly value={prompt} rows={8} aria-label="提示詞內容" onFocus={(e) => e.target.select()} />
  const replyHint = '在這裡貼上 AI 的回覆'
  const reply = <textarea className="ai-paste" rows={props.compact ? 2 : 4} placeholder={replyHint}
    aria-label="AI 的回覆" value={text} onChange={(e) => { setFeedback(undefined); onText(e.target.value) }} />

  if (props.compact) return <>
    <div className="ai-clipboard">
      <button type="button" className="btn primary block" onClick={paste}><span>從剪貼簿貼上 AI 回覆</span></button>
      <span role="status">{feedback?.paste}</span>
    </div>
    <div className="ai-reply-field">
      {reply}
      <span aria-hidden="true"><Icon name="diet" size={64} />{replyHint}</span>
    </div>
    <div className="ai-help">
      <div className="ai-clipboard">
        <button type="button" className="btn small" onClick={copy}><span>複製 AI 提示詞</span></button>
        <span role="status">{feedback?.copy}</span>
      </div>
      <details className="ai-prompt">
        <summary>使用說明與提示詞</summary>
        <p className="note">把提示詞和{what}一起傳給 AI，再將完整回覆貼在上方。核對餐點與份量後才會存入日誌。</p>
        {promptBox}
      </details>
    </div>
  </>

  return (
    <>
      <ol className="ai-steps">
        <li>
          <span>{props.step1 ?? `複製提示詞，貼到你慣用的 AI 聊天，並附上${what}。`}</span>
          <button className="btn small" onClick={copy}>複製提示詞</button>
        </li>
        <li>
          <span>把 AI 的回覆整段複製，貼回這裡。</span>
          <button className="btn small" onClick={paste}>從剪貼簿貼上</button>
        </li>
      </ol>
      {feedback && <p className="note" role="status">{feedback.copy ?? feedback.paste}</p>}
      <details className="ai-prompt">
        <summary>查看提示詞</summary>
        {promptBox}
      </details>
      {reply}
    </>
  )
}

const PORTIONS = [[100, '整份'], [75, '¾ 份'], [50, '½ 份'], [25, '¼ 份']] as const

const PEOPLE = [[1, '自己吃'], [2, '2 人'], [3, '3 人']] as const
const EXTRAS = { soup: '湯汁', sauce: '醬料' } as const

function DishEditor({ dish, index, onUpdate, onRemove }: {
  dish: ComputedDish; index: number; onUpdate: (patch: Partial<DishDraft>) => void; onRemove: () => void
}) {
  const { draft, name, rows, error, kcal, questions, sharingPending } = dish
  const bodyId = useId()
  const [open, setOpen] = useState(!!error || sharingPending || questions.length > 0)
  const [itemsOpen, setItemsOpen] = useState(!!error && rows.some(r => !r.name.trim() || r.grams <= 0))
  const types = (['soup', 'sauce'] as const).filter(kind => rows.some(r => r.base.kind === kind))
  const shared = draft.people > 1
  const customPeople = draft.customPeople ?? !PEOPLE.some(([n]) => n === draft.people)
  const portion = PORTIONS.find(([percent]) => percent === draft.percent)?.[1] ?? `${draft.percent}%`
  const summary = [
    sharingPending && !open ? '請選共食人數' : shared ? `${draft.people} 人均分` : '',
    shared ? draft.percent !== 100 && `吃了其中 ${portion}` : portion,
    ...types.map(k => draft[k] == null ? '' : `${EXTRAS[k]} ${draft[k]}%`),
  ].filter(Boolean)
  const updateRow = (i: number, patch: Partial<DishDraft['rows'][number]>) =>
    onUpdate({ rows: draft.rows.map((row, j) => i === j ? { ...row, ...patch } : row) })

  return <section className="ai-dish" aria-label={`第 ${index + 1} 道餐點`}>
    <button type="button" className="home-fold-toggle ai-dish-toggle" aria-expanded={open} aria-controls={bodyId}
      onClick={() => setOpen(!open)}>
      <span className="grow">
        <strong>{name.trim() || '未命名餐點'}</strong>
        <small>{error ? '請檢查這道餐點' : summary.join(' · ')}</small>
      </span>
      <span className="num">{error ? '待調整' : `${r0(kcal)} kcal`}</span>
    </button>
    <div id={bodyId} hidden={!open} className="ai-dish-body">
      {questions.length > 0 && <aside className="ai-questions" aria-label="核對提醒">
        <strong>請核對</strong>
        {questions.map(question => <p key={question}>{question}</p>)}
      </aside>}
      <div className="ai-control-title">
        <strong>共食人數</strong>
        {sharingPending && <span>請選擇，暫按 1 人試算</span>}
      </div>
      <div className="ai-portions" role="group" aria-label="共食人數">
        {PEOPLE.map(([people, label]) =>
          <button type="button" key={people} aria-pressed={!sharingPending && !customPeople && draft.people === people}
            onClick={() => onUpdate({ people, customPeople: false, sharingConfirmed: true })}>{label}</button>)}
        <button type="button" aria-pressed={customPeople}
          onClick={() => onUpdate({ customPeople: true })}>自訂人數</button>
      </div>
      {customPeople && <label className="ai-setting">自訂共食人數
        <NumInput min={1} step={1} value={draft.people}
          onChange={people => onUpdate({ people, sharingConfirmed: true })} />
      </label>}
      <div className="ai-control-title">
        <strong>{shared ? '自己那份吃了多少' : '實際食用份量'}</strong>
        {!error && shared && rows.some(r => !types.some(kind => r.base.kind === kind && draft[kind] != null)) &&
          <span>占原量 {+r1(draft.percent / draft.people)}%</span>}
      </div>
      <div className="ai-portions" role="group" aria-label="實際食用份量">
        {PORTIONS.map(([percent, label]) =>
          <button type="button" key={percent} aria-pressed={!draft.custom && draft.percent === percent}
            onClick={() => onUpdate({ percent, custom: false })}>{label}</button>)}
        <button type="button" aria-pressed={!!draft.custom} onClick={() => onUpdate({ custom: true })}>自訂</button>
      </div>
      {draft.custom && <label className="ai-setting">自訂份量（%）
        <NumInput value={draft.percent} onChange={percent => onUpdate({ percent })} />
      </label>}
      {types.map(k => <label className="ai-setting" key={k}>
        {EXTRAS[k]}攝取量
        <select value={draft[k] ?? ''} onChange={e => onUpdate({ [k]: e.target.value === '' ? undefined : Number(e.target.value) })}>
          <option value="">跟著份量</option>
          <option value="0">{k === 'soup' ? '沒喝' : '沒吃'}</option>
          <option value="25">少量（¼）</option>
          <option value="50">一半</option>
          <option value="100">全部</option>
        </select>
      </label>)}
      {shared && types.length > 0 && <p className="note">另選的比例也按你分到的那份計算。</p>}
      {error && <p className="planner-error" role="alert">{error}</p>}
      <div className="ai-options">
        <button type="button" aria-expanded={itemsOpen} onClick={() => setItemsOpen(!itemsOpen)}>
          食材明細（{rows.length} 項）
        </button>
        <button type="button" className="danger" onClick={onRemove}>移除整道</button>
      </div>
      {itemsOpen && <div>
        <label className="field">餐點名稱
          <input value={name} onChange={e => onUpdate({ name: e.target.value })} />
        </label>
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
      </div>}
    </div>
  </section>
}

export function MealImport(props: {
  context: PreviewContext
  replaceName?: string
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
  const pending = dishes.filter(d => d.sharingPending).length
  const total = sumMacros(items)
  const count = drafts[0]?.legacy ? `${items.length} 項` : `${dishes.length} 道`
  const invalid = !valid || !Object.values(total).every(Number.isFinite)

  return (
    <div className="ai-import ai-meal">
      {props.replaceName && <p className="note ai-replace">只取代「{props.replaceName}」，同餐其他紀錄會保留。</p>}
      {dishes.length > 0 && <button type="button" className="home-fold-toggle ai-reply-toggle" aria-expanded={showReply}
        onClick={() => setShowReply(!showReply)}>
        <span className="grow">{showReply ? '收合 AI 回覆' : '查看或修改 AI 回覆'}</span>
      </button>}
      {(!dishes.length || showReply) && <>
        {dishes.length > 0 && <p className="note">修改原文會重新解析餐點，並重設手動調整的份量和名稱。</p>}
        <PromptAndPaste compact prompt={MEAL_PROMPT} text={value.text} onText={t => onChange(mealDraft(t))} what="餐點照片" />
      </>}
      {value.error && <p className="planner-error" role="alert">{value.error}</p>}
      {dishes.length > 0 && <>
        {dishes.map((d, i) => <DishEditor key={d.draft.key ?? `${drafts.length}-${i}`} dish={d} index={i} onUpdate={patch => update(i, patch)}
          onRemove={() => onChange({ ...value, rows: [], dishes: drafts.filter((_, j) => i !== j) })} />)}
        {valid && invalid && <p className="planner-error" role="alert">合計數值過大，請檢查餐點份量。</p>}
        {!invalid && <MealPreview {...props.context} items={items} batchLabel={'本次' + mealLabel} />}
        {pending > 0 && <p className="note" role="status">還有 {pending} 道餐點需要選擇共食人數。</p>}
        <button className="btn primary block" disabled={props.saving || invalid || pending > 0}
          onClick={() => props.onAdd(dishes.flatMap(dishEntries))}>
          {props.replaceName ? '確認取代' : `加入${mealLabel}（${count}）`}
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
