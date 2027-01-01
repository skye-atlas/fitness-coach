import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import coachSticker from '../sprout-sticker.svg?inline'
import { Bar, Icon } from '../components'
import { isCardio } from '../cardio'
import { useBreakfast } from '../breakfast'
import { db, type MealLog, type MealType } from '../db'
import { currentMeal, type MealIntent } from '../mealDrafts'
import { useLocalDay } from '../hooks'
import { groupDishes } from '../dishes'
import { coachTips, type CoachTip } from '../coach'
import { goalSource } from '../goals'
import { todayWorkout } from '../workout'
import BreakfastCard, { type BreakfastHandle } from './BreakfastCard'
import './home.css'
import WeeklyReview, { useWeeklyReview } from './WeeklyReview'
import {
  addDays, formatDate, hasMacroGap, recentWeight, parseYmd, r0, r1, sumMacros,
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
  const breakfastCard = useRef<BreakfastHandle>(null)
  const [showMeals, setShowMeals] = useState<boolean>()
  const [showReview, setShowReview] = useState<boolean>()
  const [otherTips, setOtherTips] = useState(false)
  const [heard, setHeard] = useState({ top: '', at: 0 })
  const weekly = useWeeklyReview()
  const { review, data: reviewData, settings } = weekly
  const todayLogs = useLiveQuery(() => db.mealLogs.where('date').equals(today).toArray(), [today])
  const logs = todayLogs ?? []
  const breakfast = useBreakfast(today, todayLogs)
  const dishes = groupDishes(logs)
  const hasBreakfast = breakfast.logged.length > 0
  // 「這一週」一律指含今天在內的最近 7 天，和每週回顧一致；用週一歸零的話，週一早上會顯示本週什麼都沒做
  const monday = addDays(today, -6)
  const weekSessions =
    useLiveQuery(() => db.sessions.where('date').between(monday, addDays(monday, 6), true, true).toArray(), [monday]) ?? []
  const bodyLogs = useLiveQuery(() => db.bodyLogs.toArray(), []) ?? []
  const weekCardio =
    (useLiveQuery(() => db.cardioLogs.where('date').between(monday, addDays(monday, 6), true, true).toArray(), [monday]) ?? []).filter((l) => isCardio(l.activity))
  const cardioDays = new Set(weekCardio.map((l) => l.date))
  const minutes = Math.round(weekCardio.reduce((sum, log) => sum + log.minutes, 0))
  const cardioGoal = settings.weeklyCardioMinutes
  const workout = todayWorkout(reviewData?.sessions ?? [], today)
  const todayMinutes = Math.round(weekCardio.reduce((sum, log) => sum + (log.date === today ? log.minutes : 0), 0))
  const todayTraining = [workout.status === 'done' && `重訓 ${workout.sets} 組`, todayMinutes > 0 && `有氧 ${todayMinutes} 分鐘`].filter(Boolean).join(' · ')
  const activityDates = useLiveQuery(async () => {
    const [meals, sessions, body, cardio] = await Promise.all([db.mealLogs.toArray(), db.sessions.toArray(), db.bodyLogs.toArray(), db.cardioLogs.toArray()])
    return [...new Set([...meals.map((m) => m.date), ...sessions.filter((s) => s.sets.length > 0).map((s) => s.date), ...body.map((b) => b.date), ...cardio.filter((l) => isCardio(l.activity)).map((l) => l.date)])]
  }, []) ?? []

  const total = sumMacros(logs)
  const gaps = logs.filter(hasMacroGap).length
  const usingDefaults = reviewData != null && goalSource(settings, reviewData.history).isDefault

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
  const dayDone = logs.length > 0 && reviewData?.marks.find(m => m.date === today)?.dietDone === true
  const mealsOpen = showMeals ?? !dayDone
  const reviewOpen = showReview ?? (review?.verdict === 'reached' || review?.verdict === 'too-fast')
  const tips: CoachTip[] = ready
    ? coachTips({
        settings, logs, strengthDays: trainedDays.size,
        workout,
        breakfastPending: breakfast.pending.length, dayDone,
        weighedToday: bodyLogs.some((l) => l.date === today && l.weight != null),
        waistDue: settings.phase === 'recomp' && !bodyLogs.some((l) => l.waist != null && l.date > addDays(today, -7) && l.date <= today),
        verdict: review.verdict,
      })
    : [{ key: 'loading', title: '我看一下今天的紀錄', message: '…', action: '查看飲食', go: { tab: 'diet' } }]
  // 點小芽依序聽：主要提示 → 它的補充 → 下一個提示…；主要提示換了就從頭開始
  const lines = tips.flatMap((t) => [{ tip: t, text: t.message }, ...(t.more ? [{ tip: t, text: t.more }] : [])])
  const at = heard.top === tips[0].key ? heard.at % lines.length : 0
  const coach = lines[at].tip
  const alternatives = tips.filter(t => t.key !== coach.key)
  const showTip = (index: number) => {
    setOtherTips(false)
    setHeard({ top: tips[0].key, at: index })
  }
  const coachGo = () => {
    const go = coach.go
    if (!('scroll' in go)) return onNavigate(go.tab, go.tab === 'diet' ? today : go.param, go.meal)
    if (go.scroll === 'breakfast-card') breakfastCard.current?.expand()
    if (go.scroll === 'weekly-review') setShowReview(true)
    requestAnimationFrame(() => {
      const target = document.getElementById(go.scroll)
      target?.querySelector<HTMLButtonElement>('.home-fold-toggle')?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    })
  }

  const breakfastControl = <BreakfastCard ref={breakfastCard} today={today} breakfast={breakfast} refresh={refresh} dayDone={dayDone} />
  return (
    <div className="home-sticker">
      <header className="home-sticker-top">
        <span>{formatDate(today)}</span>
        <section className="streak-badge" aria-label="連續紀錄" title="飲食、重訓、有氧或體態都算">
          <img src={`${import.meta.env.BASE_URL}sticker-icons/plant.svg`} alt="" width="23" height="23" />
          {streak ? `連續 ${streak} 天` : '從今天開始'}
        </section>
      </header>
      <section className="home-sticker-hero" aria-labelledby="coach-title">
        {/* 用 SVG 畫星芒：「✳」這個字在 iOS 會被換成綠色方塊的表情符號 */}
        <span className="home-sticker-spark" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 1.5c.9 6.3 4.2 9.6 10.5 10.5-6.3.9-9.6 4.2-10.5 10.5C11.1 16.2 7.8 12.9 1.5 12 7.8 11.1 11.1 7.8 12 1.5Z" fill="#ffd84a" stroke="#243329" strokeWidth="1.6" strokeLinejoin="round" /></svg>
        </span>
        <span className="home-sticker-eyebrow">小芽教練</span>
        {alternatives.length > 0 && <button type="button" className="coach-next"
          aria-expanded={otherTips} aria-controls="other-tips" onClick={() => setOtherTips(!otherTips)}>其他建議（{alternatives.length}）</button>}
        <h1 id="coach-title">{coach.title}</h1>
        <p key={`${coach.key}-${at}`} className="home-sticker-message coach-message" aria-live="polite">{lines[at].text}</p>
        <button className="home-sticker-character" type="button" onClick={() => showTip(at + 1)} aria-label="點小芽，聽下一個提示">
          <img src={coachSticker} alt="" width="320" height="350" />
        </button>
        <button className="home-sticker-cta" type="button" onClick={coachGo}>{coach.action}<span aria-hidden="true">↗</span></button>
      </section>

      {alternatives.length > 0 && <div id="other-tips" hidden={!otherTips}>
        {alternatives.map(t => <button type="button" key={t.key}
          onClick={() => showTip(lines.findIndex(line => line.tip.key === t.key))}>{t.title}<span aria-hidden="true">›</span></button>)}
      </div>}

      <section className="home-sticker-actions" aria-label="快速記錄">
        <button className="home-sticker-action food" onClick={() => onNavigate('diet', today, { add: currentMeal() })}><Icon name="diet" size={48} /><strong>飲食</strong><small>新增一餐</small></button>
        <button className="home-sticker-action training" onClick={() => onNavigate('training', workout.status === 'active' ? 'continue' : undefined)}>
          <Icon name="training" size={48} /><strong>訓練</strong>
          <small>{workout.status === 'done' ? `已完成 ${workout.sets} 組` : workout.status === 'active' ? '繼續訓練' : '記錄組數'}</small>
        </button>
        <button className="home-sticker-action body" onClick={() => onNavigate('body')}><Icon name="body" size={48} /><strong>體態</strong><small>觀察趨勢</small></button>
      </section>

      <section className="home-sticker-nutrition" aria-label="今日營養">
        <div className="home-sticker-nutrition-head"><h2>{dayDone ? '今日營養總結' : '今天吃得如何？'}</h2><StickerRing value={total.kcal} max={settings.kcalGoal} /></div>
        <div className="home-sticker-calories"><strong>{r0(total.kcal)}</strong><span>／{r0(settings.kcalGoal)} kcal<br />已攝取</span></div>
        <Bar value={total.kcal} max={settings.kcalGoal} color="#ff7955" />
        <p className="home-sticker-remaining">{total.kcal > settings.kcalGoal ? `超出目標 ${r0(total.kcal - settings.kcalGoal)} kcal` : `${dayDone ? '距離目標' : '今日剩餘'} ${r0(settings.kcalGoal - total.kcal)} kcal`}</p>
        <div className="home-sticker-macros">
          {([
            ['protein', '蛋白質', settings.proteinGoal],
            ['carbs', '碳水化合物', settings.carbGoal],
            ['fat', '脂肪', settings.fatGoal],
          ] as const).map(([key, label, goal]) => {
            const missing = logs.some((l) => l[key] == null)
            const unknown = missing && !logs.some((l) => l[key] != null)
            return (
              <div className="macro" key={key}>
                <div className="row">
                  <span>{label}</span>
                  <span className="num muted">{unknown ? '待補填' : `${missing ? '已知 ' : ''}${r0(total[key])} / ${goal} g`}</span>
                </div>
                {unknown
                  ? <div className="bar macro-unknown" aria-hidden="true" />
                  : <Bar value={total[key]} max={goal} color={`var(--${key})`} />}
              </div>
            )
          })}
        </div>
        {gaps > 0 && (
          <p className="home-sticker-hint">有 {gaps} 筆營養資料待補填。
            {coach.action !== '去補填' && <button type="button" onClick={() => onNavigate('diet', today, {
              editId: (logs.find(row => row.kind !== 'sauce' && hasMacroGap(row)) ?? logs.find(hasMacroGap)!).id,
            })}>去補填</button>}
          </p>
        )}
        {usingDefaults && (
          <p className="home-sticker-hint">目前使用 App 預設目標。<button type="button" onClick={() => onNavigate('settings')}>建立計畫</button></p>
        )}
        {!hasBreakfast && breakfastControl}
        <section className="home-sticker-daily" aria-label="今日飲食">
          <h2>
            <button type="button" className="home-fold-toggle" aria-expanded={mealsOpen} aria-controls="daily-meal-list"
              onClick={() => setShowMeals(!mealsOpen)}>
              <span className="grow">今日飲食</span>
              <span className="num">{dayDone && '✓ 已確認 · '}{dishes.length} 筆</span>
            </button>
          </h2>
          <ul className="list" id="daily-meal-list" hidden={!mealsOpen}>
            {!logs.length && <li className="muted">今天還沒有飲食紀錄。</li>}
            {hasBreakfast && <li className="logged-breakfast">{breakfastControl}</li>}
            {MEAL_ORDER.filter(m => m !== 'breakfast').map(meal => (
              <MealRow key={meal} label={MEAL_LABEL[meal]} logs={logs.filter(l => l.meal === meal)} />
            ))}
          </ul>
        </section>
      </section>

      <section className="card home-sticker-card home-sticker-weekly">
        <h2>近 7 天運動進度</h2>
        {todayTraining && <p className="week-today">今天 · {todayTraining}</p>}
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
        <div className="week-targets">
          <button type="button" onClick={() => onNavigate('training', workout.status === 'active' ? 'continue' : undefined)}>
            <span>重訓 {trainedDays.size}{settings.weeklyWorkoutGoal > 0 && ' / ' + settings.weeklyWorkoutGoal} 天</span>
            {settings.weeklyWorkoutGoal > 0 && <Bar value={trainedDays.size} max={settings.weeklyWorkoutGoal} color="var(--accent)" />}
          </button>
          <button type="button" onClick={() => onNavigate('training', 'cardio')}>
            <span>{cardioGoal ? `有氧 ${minutes} / ${cardioGoal} 分鐘` : `有氧 ${weekCardio.length} 次，共 ${minutes} 分鐘`}</span>
            {!!cardioGoal && <Bar value={minutes} max={cardioGoal} color="var(--protein)" />}
          </button>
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

      <WeeklyReview weekly={weekly} open={reviewOpen} onToggle={() => setShowReview(!reviewOpen)} onNavigate={onNavigate} />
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

function MealRow({ label, logs }: { label: string; logs: MealLog[] }) {
  if (!logs.length) return null
  return (
    <li>
      <div className="grow">
        <strong>{label}</strong>
        <div className="sub">{groupDishes(logs).map(d => d.name).join('、')}</div>
      </div>
      <span className="num">{r0(sumMacros(logs).kcal)} kcal</span>
    </li>
  )
}
