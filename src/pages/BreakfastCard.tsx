import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import type { Breakfast } from '../breakfast'
import { Icon, MacroStats } from '../components'
import { db } from '../db'
import { addMeals } from '../meals'
import { logDetail, logName, r0, sumMacros, ymd } from '../nutrition'
import './breakfast.css'

export interface BreakfastHandle { expand: () => void }
interface Props {
  today: string
  breakfast: Breakfast
  refresh: () => void
  compact?: boolean
  dayDone?: boolean
  ref?: Ref<BreakfastHandle>
}

/** 首頁與飲食日誌用同一份勾選、配方與寫入規則。試算不會觸發這裡的儲存。 */
export default function BreakfastCard({ today, breakfast, refresh, compact, dayDone, ref }: Props) {
  const { recipe, loggedDrink, drinkMacros, extras, skip, pending, pendingTotal, logged, fmap, choose, setEaten } = breakfast
  const [feedback, setFeedback] = useState('')
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<boolean>()
  const toggle = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => ({ expand: () => setExpanded(true) }))

  if (!breakfast.ready || breakfast.notEaten) return null
  // 日誌已有早餐明細，不再重複一列完成摘要。全部取消勾選時仍可重新挑選。
  if (compact && (dayDone || (!recipe && !extras.length) || (breakfast.anyLogged && !pending.length))) return null
  const hasLog = logged.length > 0
  const open = expanded ?? (!compact && !dayDone && !hasLog && pending.length > 0)
  const heading = compact ? '使用固定早餐'
    : hasLog ? '今日早餐已記錄'
    : !recipe && !extras.length ? '未設定固定早餐'
    : !pending.length ? '選擇固定早餐'
    : dayDone ? '固定早餐' : '預定早餐'
  const amount = hasLog && !compact ? sumMacros(logged).kcal : !dayDone && pending.length ? pendingTotal.kcal : null

  function collapse() {
    setExpanded(false)
    toggle.current?.focus({ preventScroll: true })
    if (toggle.current && toggle.current.getBoundingClientRect().top < 0) {
      toggle.current.scrollIntoView({ block: 'start' })
    }
  }

  function toggleItem(key: string, checked: boolean) {
    if (today !== ymd(new Date())) return refresh()
    setEaten(key, checked)
    if (!checked && pending.length === 1) collapse()
  }

  async function logBreakfast() {
    if (today !== ymd(new Date())) return refresh()
    if (!breakfast.ready || !pending.length || saving) return
    setSaving(true)
    try {
      const reset = await db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
        const existing = await db.mealLogs.where('date').equals(today).toArray()
        const items = pending.filter((item) => !existing.some((l) => l.slot === item.slot ||
          (item.recipeId != null && !l.slot && l.meal === 'breakfast' && l.recipeId === item.recipeId)))
        if (today !== ymd(new Date()) || !items.length) return false
        return addMeals(items)
      })
      if (today !== ymd(new Date())) return refresh()
      setFeedback(reset ? '已加入早餐，請重新確認今天的飲食。' : '')
      collapse()
    } catch {
      setFeedback('記錄失敗，請再試一次。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section id="breakfast-card" className={compact ? 'bf-compact' : 'card home-sticker-card home-sticker-breakfast home-fold'} aria-label="今日早餐">
      <h2>
        <button type="button" className="home-fold-toggle" ref={toggle} aria-expanded={open} aria-controls="breakfast-detail"
          onClick={() => setExpanded(!open)}>
          {!compact && <Icon name="diet" size={32} />}
          <span className="grow" aria-live="polite">{hasLog && !compact && '✓ '}{heading}</span>
          {amount != null && <span className="num">{r0(amount)} kcal</span>}
        </button>
      </h2>
      {feedback && <p className="note" role="status">{feedback}</p>}
      <div hidden={!open} id="breakfast-detail">
        {hasLog && !breakfast.anyLogged && <p className="note">早餐已在日誌記錄，以下只勾選尚未記錄的項目。</p>}
        {loggedDrink ? (
          <>
            <label className="bf-row">
              <input type="checkbox" checked disabled />
              <span className="grow"><strong>五穀飲品</strong><span className="sub">{logName(loggedDrink)} · 已記錄</span></span>
              <span className="num">{r0(loggedDrink.kcal)} kcal</span>
            </label>
            {loggedDrink.detail && <details><summary>查看記錄時的配方</summary><p className="note">{logDetail(loggedDrink)}</p></details>}
          </>
        ) : recipe && drinkMacros ? (
          <>
            <label className="bf-row">
              <input
                type="checkbox"
                checked={!skip.drink}
                onChange={(e) => toggleItem('drink', e.target.checked)}
              />
              <span className="grow">
                <strong>五穀飲品</strong>
                <span className="sub">{recipe.name}</span>
              </span>
              <span className="num">{r0(drinkMacros.kcal)} kcal</span>
            </label>
            <details><summary>查看飲品配方與克數</summary><ul className="list bf-ingredients">
              {recipe.items.map((it, i) => (
                <li key={i}>
                  <span className="grow">{fmap.get(it.foodId)?.name ?? '（已刪除的食材）'}</span>
                  <strong className="num">{it.grams} g</strong>
                </li>
              ))}
            </ul></details>
          </>
        ) : (
          <p className="muted">今天沒有排定飲品配方（自由選擇日）。可到「飲食 → 飲食計畫」設定。</p>
        )}

        {extras.map((r) => (
          <div className="bf-row bf-extra" key={r.key}>
            <label className="bf-toggle">
              <input
                type="checkbox"
                aria-label={`今天有吃${r.label}`}
                checked={!!r.logged || !skip[r.key]}
                disabled={!!r.logged}
                onChange={(e) => toggleItem(r.key, e.target.checked)}
              />
              <strong>{r.label}</strong>
            </label>
            <span className="grow">
              {r.logged ? (
                <span className="sub">{logName(r.logged)} · 已記錄</span>
              ) : (
                <select aria-label={`${r.label}選項`} value={r.opt?.id ?? 0} onChange={(e) => choose(r.key, Number(e.target.value))}>
                  {r.opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              )}
            </span>
            <span className="num">{r0(r.logged ? r.logged.kcal : r.m.kcal)} kcal</span>
          </div>
        ))}

        {pending.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <MacroStats m={pendingTotal} />
          </div>
        )}
        {pending.length > 0 && (
          <button className="btn primary block" style={{ marginTop: 12 }} disabled={saving} onClick={logBreakfast}>
            {saving ? '記錄中…' : `我吃了，記錄早餐（${pending.length} 項）`}
          </button>
        )}
        {hasLog && !compact && <p className="note">已記錄的餐點可在飲食日誌調整。</p>}
        {!hasLog && pending.length > 0 && (
          <button type="button" className="bf-skip" onClick={() => {
            if (today !== ymd(new Date())) return refresh()
            breakfast.releasePending()
            collapse()
          }}>今天略過固定早餐</button>
        )}
      </div>
    </section>
  )
}
