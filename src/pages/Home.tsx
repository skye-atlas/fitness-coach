import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import coachSticker from '../sprout-sticker.svg?inline'
import { Bar, Icon, MacroStats } from '../components'
import { isCardio } from '../cardio'
import { useBreakfast } from '../breakfast'
import { db, type MealLog, type MealType } from '../db'
import { clearConfirmation } from '../meals'
import { currentMeal, type MealIntent } from '../mealDrafts'
import { useFoods, useLocalDay, useSettings } from '../hooks'
import { mealBudget } from '../budget'
import { coachTips, type CoachTip } from '../coach'
import { goalSource } from '../goals'
import { todayWorkout } from '../workout'
import DayConfirm from './DayConfirm'
import MealBudget from './MealBudget'
import WeeklyReview, { useWeeklyReview } from './WeeklyReview'
import {
  addDays, formatDate, hasMacroGap, logName, recentWeight, parseYmd, r0, r1, sumMacros, ymd,
} from '../nutrition'

export const MEAL_LABEL: Record<MealType, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '點心',
}
export const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack']

type HomeProps = { onNavigate: (tab: 'diet' | 'training' | 'body' | 'settings', date?: string, meal?: MealIntent) => void }

export default function Home(props: HomeProps) {
  const { day, refresh } = useLocalDay()
  return <Today key={day} today={day} refresh={refresh} {...props} />
}

function Today({ onNavigate, today, refresh }: HomeProps & { today: string; refresh: () => void }) {
  const [feedback, setFeedback] = useState('')
  const [saving, setSaving] = useState(false)
  const [heard, setHeard] = useState({ top: '', at: 0 })
  const dayOfMonth = parseYmd(today).getDate()
  const settings = useSettings()
  const { review, data: reviewData } = useWeeklyReview()
  const { fmap } = useFoods()
  const todayLogs = useLiveQuery(() => db.mealLogs.where('date').equals(today).toArray(), [today])
  const logs = todayLogs ?? []
  const breakfast = useBreakfast(today, todayLogs)
  const { recipe, loggedDrink, drinkMacros, extras, skip, pending, pendingTotal, anyLogged, choose, setEaten } = breakfast
  // 「這一週」一律指含今天在內的最近 7 天，和每週回顧一致；用週一歸零的話，週一早上會顯示本週什麼都沒做
  const monday = addDays(today, -6)
  const weekSessions =
    useLiveQuery(() => db.sessions.where('date').between(monday, addDays(monday, 6), true, true).toArray(), [monday]) ?? []
  const bodyLogs = useLiveQuery(() => db.bodyLogs.toArray(), []) ?? []
  const weekCardio =
    (useLiveQuery(() => db.cardioLogs.where('date').between(monday, addDays(monday, 6), true, true).toArray(), [monday]) ?? []).filter((l) => isCardio(l.activity))
  const cardioDays = new Set(weekCardio.map((l) => l.date))
  const activityDates = useLiveQuery(async () => {
    const [meals, sessions, body, cardio] = await Promise.all([db.mealLogs.toArray(), db.sessions.toArray(), db.bodyLogs.toArray(), db.cardioLogs.toArray()])
    return [...new Set([...meals.map((m) => m.date), ...sessions.filter((s) => s.sets.length > 0).map((s) => s.date), ...body.map((b) => b.date), ...cardio.filter((l) => isCardio(l.activity)).map((l) => l.date)])]
  }, []) ?? []

  const total = sumMacros(logs)
  const gaps = logs.filter(hasMacroGap).length
  const usingDefaults = reviewData != null && goalSource(settings, reviewData.history).isDefault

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
        await db.mealLogs.bulkAdd(items)
        return clearConfirmation(today)
      })
      if (today !== ymd(new Date())) return refresh()
      setFeedback(reset ? '已加入早餐，請重新確認今天的飲食。' : '早餐已記錄，今日營養進度已更新。')
    } catch {
      setFeedback('記錄失敗，請再試一次。')
    } finally {
      setSaving(false)
    }
  }

  const { latest, average } = recentWeight(bodyLogs, today, settings.planStartDate)
  const trainedDays = new Set(weekSessions.filter((s) => s.sets.length > 0).map((s) => s.date))
  const activeDates = new Set(activityDates)
  let streakDate = activeDates.has(today) ? today : addDays(today, -1)
  let streak = 0
  while (activeDates.has(streakDate)) {
    streak++
    streakDate = addDays(streakDate, -1)
  }
  // 小芽的提示：資料都讀到才判斷，避免先閃過一個不對的提示
  const ready = reviewData != null && review != null && breakfast.ready
  const marks = new Map(reviewData?.marks.map((m) => [m.date, m.dietDone]))
  const yesterday = addDays(today, -1)
  const tips: CoachTip[] = ready
    ? coachTips({
        settings, logs, strengthDays: trainedDays.size,
        workout: todayWorkout(reviewData.sessions, today),
        budget: mealBudget(settings, logs, pending),
        breakfastPending: pending.length,
        dayDone: logs.length > 0 && marks.get(today) === true,
        yesterdayPending: marks.get(yesterday) == null && reviewData.mealLogs.some((l) => l.date === yesterday),
        weighedToday: bodyLogs.some((l) => l.date === today && l.weight != null),
        verdict: review.verdict,
      })
    : [{ key: 'loading', title: '我看一下今天的紀錄', message: '…', action: '查看飲食', go: { tab: 'diet' } }]
  // 點小芽依序聽：主要提示 → 它的補充 → 下一個提示…；主要提示換了就從頭開始
  const lines = tips.flatMap((t) => [{ tip: t, text: t.message }, ...(t.more ? [{ tip: t, text: t.more }] : [])])
  const at = heard.top === tips[0].key ? heard.at % lines.length : 0
  const coach = lines[at].tip
  const coachGo = () => {
    if ('scroll' in coach.go) document.getElementById(coach.go.scroll)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    else onNavigate(coach.go.tab, coach.go.tab === 'diet' ? today : coach.go.param, coach.go.meal)
  }

  return (
    <div className="home-sticker">
      <header className="home-sticker-top"><span>{formatDate(today)}</span><span>小芽的健康俱樂部</span></header>
      <section className="home-sticker-hero" aria-labelledby="coach-title">
        {/* 用 SVG 畫星芒：「✳」這個字在 iOS 會被換成綠色方塊的表情符號 */}
        <span className="home-sticker-spark" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 1.5c.9 6.3 4.2 9.6 10.5 10.5-6.3.9-9.6 4.2-10.5 10.5C11.1 16.2 7.8 12.9 1.5 12 7.8 11.1 11.1 7.8 12 1.5Z" fill="#ffd84a" stroke="#243329" strokeWidth="1.6" strokeLinejoin="round" /></svg>
        </span>
        <span className="home-sticker-eyebrow">小芽教練</span>
        {lines.length > 1 && <button type="button" className="coach-next" aria-label={`第 ${at + 1} 則，共 ${lines.length} 則，下一則`} onClick={() => setHeard({ top: tips[0].key, at: at + 1 })}>{at + 1} / {lines.length} ›</button>}
        <h1 id="coach-title">{coach.title}</h1>
        <p key={`${coach.key}-${at}`} className="home-sticker-message coach-message" aria-live="polite">{lines[at].text}</p>
        <button className="home-sticker-character" type="button" onClick={() => setHeard({ top: tips[0].key, at: at + 1 })} aria-label="點小芽，聽下一個提示">
          <img src={coachSticker} alt="" width="320" height="350" />
        </button>
        <button className="home-sticker-cta" type="button" onClick={coachGo}>{coach.action}<span aria-hidden="true">↗</span></button>
      </section>

      <section className="home-sticker-actions" aria-label="快速記錄">
        <button className="home-sticker-action food" onClick={() => onNavigate('diet', today, { add: currentMeal() })}><Icon name="diet" size={48} /><strong>飲食</strong><small>新增一餐</small></button>
        <button className="home-sticker-action training" onClick={() => onNavigate('training')}><Icon name="training" size={48} /><strong>訓練</strong><small>記錄組數</small></button>
        <button className="home-sticker-action body" onClick={() => onNavigate('body')}><Icon name="body" size={48} /><strong>體態</strong><small>觀察趨勢</small></button>
      </section>

      {feedback && <p className="feedback" role="status">{feedback}</p>}

      <DayConfirm onOpenDay={(date) => onNavigate('diet', date)} />

      <section className="home-sticker-nutrition" aria-label="今日營養">
        <div className="home-sticker-nutrition-head"><h2>今天吃得如何？</h2><StickerRing value={total.kcal} max={settings.kcalGoal} /></div>
        <div className="home-sticker-calories"><strong>{r0(total.kcal)}</strong><span>／{r0(settings.kcalGoal)} kcal<br />已攝取</span></div>
        <Bar value={total.kcal} max={settings.kcalGoal} color="#ff7955" />
        <p className="home-sticker-remaining">{total.kcal > settings.kcalGoal ? `超出目標 ${r0(total.kcal - settings.kcalGoal)} kcal` : `距離每日目標還有 ${r0(settings.kcalGoal - total.kcal)} kcal`}</p>
        <div className="home-sticker-macros">
          <Macro label="蛋白質" value={total.protein} goal={settings.proteinGoal} color="var(--protein)" />
          <Macro label="碳水化合物" value={total.carbs} goal={settings.carbGoal} color="var(--carbs)" />
          <Macro label="脂肪" value={total.fat} goal={settings.fatGoal} color="var(--fat)" />
        </div>
        <MealBudget today={today} goals={settings} logs={logs} breakfast={breakfast} />
        {gaps > 0 && (
          <p className="home-sticker-hint">有 {gaps} 筆餐點的營養素沒填，上面只算已知的部分，實際可能更高。<button type="button" onClick={() => onNavigate('diet', today, { editId: logs.find(hasMacroGap)!.id })}>去補填</button></p>
        )}
        {usingDefaults && (
          <p className="home-sticker-hint">目標是 App 預設值，還沒依你的資料規劃，先當參考就好。<button type="button" onClick={() => onNavigate('settings')}>建立計畫</button></p>
        )}
      </section>

      <section className="home-sticker-streak" aria-label="連續紀錄">
        <img src={`${import.meta.env.BASE_URL}sticker-icons/plant.svg`} alt="" width="52" height="52" />
        <div className="home-sticker-streak-copy"><span>持續留下紀錄</span><strong>{streak ? `連續 ${streak} 天` : '從今天開始'}</strong><small>{streak && !activeDates.has(today) ? '今天記下一筆，就能接著累積。' : '飲食、重訓、有氧或體態都算。'}</small></div>
        <div className="streak-stamps" aria-label={`目前達成 ${[3, 7, 14].filter((n) => streak >= n).length} 個里程碑`}>
          {[3, 7, 14].map((n) => <span key={n} className={streak >= n ? 'earned' : ''} title={`連續 ${n} 天`}>{n}<small>天</small></span>)}
        </div>
      </section>

      <section id="breakfast-card" className="card home-sticker-card home-sticker-breakfast">
        <div className="row between home-sticker-card-head">
          <img src={`${import.meta.env.BASE_URL}sticker-icons/food.svg`} alt="" width="38" height="38" />
          <h2>今日早餐</h2>
          <span className="muted">每月 {dayOfMonth} 號固定配方</span>
        </div>

        {loggedDrink ? (
          <>
            <label className="bf-row">
              <input type="checkbox" checked disabled />
              <span className="grow"><strong>五穀飲品</strong><span className="sub">{logName(loggedDrink)} · 已記錄</span></span>
              <span className="num">{r0(loggedDrink.kcal)} kcal</span>
            </label>
            {loggedDrink.detail && <details><summary>查看記錄時的配方</summary><p className="note">{loggedDrink.detail}</p></details>}
          </>
        ) : recipe && drinkMacros ? (
          <>
            <label className="bf-row">
              <input
                type="checkbox"
                checked={!skip.drink}
                onChange={(e) => setEaten('drink', e.target.checked)}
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
                onChange={(e) => setEaten(r.key, e.target.checked)}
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
        <button className="btn primary block" style={{ marginTop: 12 }} disabled={!breakfast.ready || !pending.length || saving} onClick={logBreakfast}>
          {saving ? '記錄中…' : pending.length ? `我吃了，記錄早餐（${pending.length} 項）` : anyLogged ? '✓ 今日早餐已記錄' : '請勾選要記錄的項目'}
        </button>
        <p className="note">沒吃的項目取消勾選即可；選項可到「飲食 → 飲食計畫」調整。</p>
      </section>

      <section className="card home-sticker-card home-sticker-daily">
        <h2>今日飲食</h2>
        <ul className="list">
          {MEAL_ORDER.map((meal) => (
            <MealRow key={meal} label={MEAL_LABEL[meal]} logs={logs.filter((l) => l.meal === meal)} />
          ))}
        </ul>
      </section>

      <WeeklyReview onNavigate={onNavigate} />

      <section className="card home-sticker-card home-sticker-weekly">
        <h2>近 7 天運動進度</h2>
        <div className="week">
          {Array.from({ length: 7 }, (_, i) => i).map((i) => {
            const date = addDays(monday, i)
            const d = '日一二三四五六'[parseYmd(date).getDay()]
            const done = trainedDays.has(date)
            const cardio = cardioDays.has(date)
            const label = done && cardio ? '重訓與有氧' : done ? '重訓' : cardio ? '有氧' : '未運動'
            return (
              <div key={date}>
                <div className="day">{d}</div>
                <div
                  className={`dot ${done ? 'done' : cardio ? 'cardio' : ''} ${date === today ? 'today' : ''}`}
                  role="img"
                  aria-label={`星期${d}：${label}`}
                >
                  {done ? '✓' : cardio ? '♥' : ''}
                </div>
                <div className="day-tag">{done && cardio ? '重訓＋有氧' : done ? '重訓' : cardio ? '有氧' : ''}</div>
              </div>
            )
          })}
        </div>
        <div className="muted">
          重訓 {trainedDays.size} / {settings.weeklyWorkoutGoal} 天 ·有氧 {weekCardio.length} 次，共 {Math.round(weekCardio.reduce((s, l) => s + l.minutes, 0))} 分鐘
        </div>
      </section>

      <section className="card home-sticker-card home-sticker-weight">
        <h2>體重</h2>
        {latest ? (
          <div className="grid2">
            <div className="stat">
              <div className="stat-label">最新（{latest.date.slice(5)}）</div>
              <div className="stat-value">{r1(latest.weight!)}<span className="stat-unit"> kg</span></div>
            </div>
            <div className="stat">
              <div className="stat-label">7 日平均</div>
              <div className="stat-value">{average == null ? '累積中' : <>{r1(average)}<span className="stat-unit"> kg</span></>}</div>
            </div>
          </div>
        ) : (
          <p className="muted">尚未記錄體重，到「體態」頁新增第一筆。</p>
        )}
      </section>
    </div>
  )
}

function StickerRing({ value, max }: { value: number; max: number }) {
  const radius = 17
  const circumference = 2 * Math.PI * radius
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  return (
    <svg className="home-sticker-ring" viewBox="0 0 48 48" role="img" aria-label={`今日已攝取 ${r0(value)}，目標 ${r0(max)} 大卡`}>
      <circle cx="24" cy="24" r="21" fill="#d4f54a" stroke="#243329" strokeWidth="2.5" />
      <circle cx="24" cy="24" r={radius} fill="none" stroke="#fff8e8" strokeWidth="6" />
      <circle cx="24" cy="24" r={radius} fill="none" stroke="#ff7955" strokeWidth="6" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - pct)} transform="rotate(-90 24 24)" />
      <circle cx="24" cy="24" r="9" fill="#fff8e8" />
    </svg>
  )
}

function Macro(props: { label: string; value: number; goal: number; color: string }) {
  return (
    <div className="macro">
      <div className="row between">
        <span>{props.label}</span>
        <span className="num muted">{r0(props.value)} / {props.goal} g</span>
      </div>
      <Bar value={props.value} max={props.goal} color={props.color} />
    </div>
  )
}

function MealRow({ label, logs }: { label: string; logs: MealLog[] }) {
  return (
    <li>
      <div className="grow">
        <strong>{label}</strong>
        <div className="sub">{logs.length ? logs.map(logName).join('、') : '尚未記錄'}</div>
      </div>
      <span className="num">{logs.length ? `${r0(sumMacros(logs).kcal)} kcal` : '—'}</span>
    </li>
  )
}
