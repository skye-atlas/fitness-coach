import { useState } from 'react'
import { db, type MealLog, type MealType } from '../db'
import { newDishId } from '../dishes'
import { syncDayMark, RECONFIRM } from '../meals'
import { useMealDraft } from '../mealDrafts'
import DraftNotice from './DraftNotice'
import { logDetail, ymd } from '../nutrition'
import { MEAL_LABEL, MEAL_ORDER } from './Home'

const PORTIONS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3]

export const MACRO_FIELDS = [
  ['kcal', '熱量 kcal（必填）'], ['protein', '蛋白質 g'], ['carbs', '碳水 g'], ['fat', '脂肪 g'],
] as const
export type MacroText = Record<(typeof MACRO_FIELDS)[number][0], string>

export const fmtNum = (n: number | undefined) => (n == null ? '' : String(Math.round(n * 10) / 10))

/** 欄位文字轉數字：空白是 undefined（未填），負數或不是數字是 null（無效） */
export function parseNum(t: string): number | undefined | null {
  if (t.trim() === '') return undefined
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** 熱量有填、其他欄位沒有無效的數字，才回傳可以存的營養值 */
export function parseMacros(v: MacroText) {
  const kcal = parseNum(v.kcal), protein = parseNum(v.protein), carbs = parseNum(v.carbs), fat = parseNum(v.fat)
  if (kcal == null || protein === null || carbs === null || fat === null) return null
  return { kcal, protein, carbs, fat }
}

export function MacroInputs({ value, onChange, focus }: { value: MacroText; focus?: keyof MacroText; onChange: (v: MacroText) => void }) {
  return (
    <>
      <div className="grid2">
        {MACRO_FIELDS.map(([k, label]) => (
          <label className="field" key={k}>
            {label}
            <input
              autoFocus={k === focus}
              type="number" inputMode="decimal" min="0" step="any"
              placeholder={k === 'kcal' ? '例：450' : '不知道可留空'}
              value={value[k]}
              onChange={(e) => onChange({ ...value, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <p className="note">留空表示未知，確定沒有才填 0。</p>
    </>
  )
}

/** 修改已記錄的一筆餐點：改的是這筆紀錄本身，不影響食譜和食材庫 */
export default function EditMeal({ log, onClose, fill, gapCount, onRemove }: {
  log: MealLog
  fill: boolean
  gapCount: number
  onClose: (msg?: string) => void
  onRemove?: () => Promise<boolean>
}) {
  const startPortion = log.portion ?? 1
  const state = useMealDraft('edit:' + log.id, {
    name: log.name, meal: log.meal, portion: startPortion, typed: {} as Partial<MacroText>,
  })
  const { draft, setDraft, clear } = state
  const { portion, meal, name, typed } = draft
  // 以紀錄裡的精確值換算，來回切換份量不會累積四捨五入的誤差
  const scaled = (k: keyof MacroText) => (log[k] == null ? undefined : (log[k]! * portion) / startPortion)
  const initial: MacroText = {
    kcal: fmtNum(scaled('kcal')), protein: fmtNum(scaled('protein')), carbs: fmtNum(scaled('carbs')), fat: fmtNum(scaled('fat')),
  }
  const values: MacroText = { ...initial, ...typed }
  const [error, setError] = useState('')
  const parsed = parseMacros(values)

  async function save() {
    if (!parsed || !name.trim() || log.date > ymd(new Date())) return
    // 沒動過的欄位保留原本的精確值，不因為畫面只顯示到小數一位而被四捨五入
    const keep = (k: keyof MacroText) => (values[k] === initial[k] ? scaled(k) : parsed[k])
    // 補填原本空白的欄位不算覆寫；改掉已知的數值才會和原本的描述對不上
    const overridden = MACRO_FIELDS.some(([k]) => log[k] != null && values[k] !== initial[k])
    try {
      const reset = await db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
        const kcal = keep('kcal')!
        // 移到其他餐別時獨立成一筆，不能順帶移動或改名其餘食材。
        const detach = meal !== log.meal && log.dishId && (await db.mealLogs.where('date').equals(log.date)
          .filter(row => row.meal === log.meal && row.dishId === log.dishId).count()) > 1
        const updated = await db.mealLogs.update(log.id, {
          ...(detach ? { dishId: newDishId(), dishName: name.trim() } : {}),
          name: name.trim(), meal, kcal, protein: keep('protein'), carbs: keep('carbs'), fat: keep('fat'),
          portion: portion === 1 ? undefined : portion,
          ...(overridden ? { edited: true } : {}),
        })
        if (!updated) throw new Error('找不到餐點')
        return syncDayMark(log.date, [meal], kcal !== log.kcal)
      })
      clear()
      onClose('已更新這筆紀錄。' + (reset ? RECONFIRM : ''))
    } catch {
      setError('儲存失敗，請再試一次。')
    }
  }

  return (
    <section className="card">
      <div className="row between add-head">
        <h2>{log.dishId ? '編輯食材' : '編輯餐點'}</h2>
        <button className="btn small" onClick={() => onClose()}>返回日誌</button>
      </div>
      <p className="note">{log.date} · {MEAL_LABEL[log.meal]}{fill && gapCount > 0 && ` · 尚有 ${gapCount} 筆待補填`}</p>
      {log.dishName && <p className="note">{log.dishName} · 只調整這項食材{log.grams != null && `（${fmtNum(log.grams * portion)} g）`}</p>}
      <label className="field" style={{ margin: '14px 0 10px' }}>
        名稱
        <input value={name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </label>
      <div className="grid2" style={{ marginBottom: 10 }}>
        <label className="field">
          餐別
          <select value={meal} onChange={(e) => setDraft({ ...draft, meal: e.target.value as MealType })}>
            {MEAL_ORDER.map((m) => <option key={m} value={m}>{MEAL_LABEL[m]}</option>)}
          </select>
        </label>
        <label className="field">
          份量
          {/* 換份量時，已知的數值一律重新換算；原本空白、剛補填的欄位保留 */}
          <select value={portion} onChange={(e) => setDraft({
            ...draft, portion: Number(e.target.value),
            typed: Object.fromEntries(Object.entries(typed).filter(([k]) => log[k as keyof MacroText] == null)),
          })}>
            {(PORTIONS.includes(startPortion) ? PORTIONS : [...PORTIONS, startPortion].sort((a, b) => a - b)).map((p) => <option key={p} value={p}>{p} 份</option>)}
          </select>
        </label>
      </div>
      <p className="note" style={{ marginTop: 0 }}>吃了兩份就把份量改成 2，熱量和營養素會自動換算。</p>
      <MacroInputs value={values} focus={fill ? MACRO_FIELDS.find(([k]) => values[k] === '')?.[0] : undefined}
        onChange={(v) => setDraft({ ...draft, typed: Object.fromEntries(Object.entries(v).filter(([k, n]) => n !== initial[k as keyof MacroText])) })} />
      {log.detail && <p className="note">{logDetail({ ...log, portion })}</p>}
      {(log.recipeId != null || log.slot != null) && <p className="note">只會改這一筆紀錄，不會更動原食譜或飲品計畫。</p>}
      {error && <p className="planner-error" role="alert">{error}</p>}
      <button className="btn primary block" style={{ marginTop: 12 }} disabled={!parsed || !name.trim()} onClick={save}>儲存</button>
      {onRemove && <button type="button" className="dish-remove-item" onClick={async () => {
        if (await onRemove()) clear()
        else setError('移除失敗，請再試一次。')
      }}>移除這項食材</button>}
      <DraftNotice {...state} />
    </section>
  )
}
