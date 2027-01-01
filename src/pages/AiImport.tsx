import { useMemo, useState } from 'react'
import { LABEL_PROMPT, MEAL_PROMPT, parseLabel, parseMeal, type ImportItem } from '../aiImport'
import { Icon, MacroStats, NumInput } from '../components'
import { db, type Food } from '../db'
import { foodMacros, hasMacroGap, macroText, r0, r1, type PartialMacros } from '../nutrition'
import MealPreview, { type PreviewContext } from './MealPreview'

/** 複製提示詞、貼上回覆這兩步，一餐匯入與營養標示匯入共用 */
export function PromptAndPaste(props: { prompt: string; text: string; onText: (t: string) => void; what: string; step1?: string }) {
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
      {copied && <p className="note" role="status">{copied}</p>}
      <details className="ai-prompt">
        <summary>查看提示詞</summary>
        <textarea readOnly value={prompt} rows={8} aria-label="提示詞內容" onFocus={(e) => e.target.select()} />
      </details>
      <textarea
        className="ai-paste"
        rows={4}
        placeholder="在這裡貼上 AI 的回覆"
        aria-label="AI 的回覆"
        value={text}
        onChange={(e) => onText(e.target.value)}
      />
    </>
  )
}

interface Row {
  name: string
  grams: number
  base: ImportItem
}

export interface ImportedEntry {
  name: string
  detail?: string
  m: PartialMacros
}

/** 一餐匯入：解析後可調整每一項的重量，名稱和食材庫相同的項目改用食材庫的數值 */
export interface ImportDraft { text: string; rows: Row[]; error: string }

export function MealImport(props: {
  context: PreviewContext
  foods: Food[]; mealLabel: string; onAdd: (entries: ImportedEntry[]) => void
  value: ImportDraft; onChange: (draft: ImportDraft) => void; saving: boolean
}) {
  const { foods, mealLabel, onAdd, value, onChange } = props
  const { text, rows, error } = value
  const setRows = (rows: Row[]) => onChange({ ...value, rows })

  function load(t: string) {
    const res = parseMeal(t)
    onChange(res.ok
      ? { text: t, rows: res.value.map((it) => ({ name: it.name, grams: it.grams, base: it })), error: '' }
      : { text: t, rows: [], error: res.error })
  }

  const byName = useMemo(() => new Map(foods.map((f) => [f.name, f])), [foods])

  const computed = rows.map((r) => {
    const local = byName.get(r.name.trim())
    // 食材庫有同名食材就用自己的數值；否則依 AI 給的數字按重量等比例換算
    const k = r.base.grams > 0 ? r.grams / r.base.grams : 1
    const scale = (n: number | undefined) => (n == null ? undefined : n * k)
    const m: PartialMacros = local
      ? foodMacros(local, r.grams)
      : { kcal: r.base.kcal * k, protein: scale(r.base.protein), carbs: scale(r.base.carbs), fat: scale(r.base.fat) }
    return { ...r, local: !!local, m }
  })
  const invalidWeight = computed.some((c) => (c.base.grams > 0 || c.local) && c.grams <= 0)
  const update = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  return (
    <div className="ai-import">
      <PromptAndPaste prompt={MEAL_PROMPT} text={text} onText={load} what="餐點照片和補充說明" />
      {error && <p className="planner-error" role="alert">{error}</p>}

      {computed.length > 0 && (
        <>
          <h3>確認內容（{computed.length} 項）</h3>
          <ul className="list ai-items">
            {computed.map((c, i) => (
              <li key={i}>
                <div className="grow">
                  <input value={c.name} aria-label="品項名稱" onChange={(e) => update(i, { name: e.target.value })} />
                  <div className="sub">
                    {r0(c.m.kcal)} kcal · {macroText(c.m)}
                    {c.local && ' · 使用食材庫的數值'}
                  </div>
                  {c.base.note && <div className="sub">AI 的假設：{c.base.note}</div>}
                  {!c.local && c.base.suspect && <div className="sub ai-warn">熱量和三大營養素對不上，建議回頭問 AI 或自行修正。</div>}
                </div>
                {c.base.grams > 0 || c.local ? (
                  <>
                    <NumInput className="narrow" ariaLabel={`${c.name} 重量（g）`} value={c.grams} onChange={(n) => update(i, { grams: n })} />
                    <span className="muted">g</span>
                  </>
                ) : (
                  <span className="muted">未提供重量</span>
                )}
                <button className="icon-btn" aria-label={`移除 ${c.name}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  <Icon name="trash" size={20} />
                </button>
              </li>
            ))}
          </ul>
          <p className="note">照片為估算值，修改重量可同步換算營養。{computed.some((c) => hasMacroGap(c.m)) && '缺少的營養素可稍後補填。'}</p>
          {invalidWeight
            ? <p className="planner-error" role="alert">請填入大於 0 的重量，或移除沒吃的品項。</p>
            : <MealPreview {...props.context} items={computed.map((c) => c.m)} />}
          <button
            className="btn primary block"
            style={{ marginTop: 12 }}
            disabled={props.saving || invalidWeight}
            onClick={() =>
              onAdd(computed.map((c) => ({ name: c.grams > 0 ? `${c.name.trim() || '未命名'} ${c.grams}g` : c.name.trim() || '未命名', detail: c.base.note, m: c.m })))
            }
          >
            加入{mealLabel}（{computed.length} 項）
          </button>
        </>
      )}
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
