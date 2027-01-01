import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { isBreakfastDrink, type Breakfast } from '../breakfast'
import { Icon, MacroStats } from '../components'
import { db } from '../db'
import { groupDishes } from '../dishes'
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

/** 首頁與飲食日誌用同一份勾選、配方與寫入規則。 */
export default function BreakfastCard({ today, breakfast, refresh, compact, dayDone, ref }: Props) {
  const { recipe, loggedDrink, drinkMacros, pendingDrink, logged, fmap, setDrinkIncluded } = breakfast
  const [feedback, setFeedback] = useState('')
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<boolean>()
  const toggle = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => ({ expand: () => setExpanded(true) }))

  if (!breakfast.ready) return null
  const hasLog = logged.length > 0
  // 日誌另有早餐明細，飲品已記錄或沒有排定時不顯示額外入口。
  if (compact && (dayDone || !recipe || loggedDrink)) return null
  if (!hasLog && (dayDone || !recipe)) return null
  const open = expanded ?? (!compact && !breakfast.hasMeals && !!pendingDrink)
  const heading = compact ? '使用固定早餐飲品'
    : !pendingDrink ? '選擇固定早餐飲品'
    : breakfast.hasMeals ? '固定早餐飲品' : '預定早餐飲品'
  const amount = hasLog && !compact ? sumMacros(logged).kcal : (compact || !breakfast.hasMeals) ? pendingDrink?.kcal : null

  function collapse() {
    setExpanded(false)
    toggle.current?.focus({ preventScroll: true })
    if (toggle.current && toggle.current.getBoundingClientRect().top < 0) {
      toggle.current.scrollIntoView({ block: 'start' })
    }
  }

  function toggleDrink(checked: boolean) {
    if (today !== ymd(new Date())) return refresh()
    setDrinkIncluded(checked)
    if (!checked) collapse()
  }

  async function logBreakfast() {
    if (today !== ymd(new Date())) return refresh()
    if (!breakfast.ready || !pendingDrink || saving) return
    setSaving(true)
    try {
      const reset = await db.transaction('rw', db.mealLogs, db.dayMarks, async () => {
        const existing = await db.mealLogs.where('date').equals(today).toArray()
        if (today !== ymd(new Date()) || existing.some(row => isBreakfastDrink(row, pendingDrink.recipeId))) return false
        return addMeals([pendingDrink])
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
    <section id="breakfast-card" className={compact ? 'bf-compact' : 'home-breakfast home-fold'} aria-label="今日早餐">
      <h2>
        <button type="button" className="home-fold-toggle" ref={toggle} aria-expanded={open} aria-controls="breakfast-detail"
          onClick={() => setExpanded(!open)}>
          {!compact && !hasLog && <Icon name="diet" size={26} />}
          <span className="grow" aria-live="polite">{hasLog && !compact ? <>
            <span className="bf-done">今日早餐已記錄</span>
            <span className="sub">{groupDishes(logged).map(d => d.name).join('、')}</span>
          </> : heading}</span>
          {amount != null && <span className="num">{r0(amount)} kcal</span>}
        </button>
      </h2>
      {feedback && <p className="note" role="status">{feedback}</p>}
      <div hidden={!open} id="breakfast-detail">
        {hasLog && !loggedDrink && recipe && <p className="note">已記錄其他早餐，這裡只會加入飲品。</p>}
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
                checked={!!pendingDrink}
                onChange={(e) => toggleDrink(e.target.checked)}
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
        ) : null}

        {pendingDrink && <>
          <div style={{ marginTop: 12 }}>
            <MacroStats m={pendingDrink} />
          </div>
          <button className="btn primary block" style={{ marginTop: 12 }} disabled={saving} onClick={logBreakfast}>
            {saving ? '記錄中…' : '記錄早餐飲品'}
          </button>
        </>}
        {hasLog && !compact && <p className="note">已記錄的餐點可在飲食日誌調整。</p>}
      </div>
    </section>
  )
}
