import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db } from '../db'
import { addGoalRecord } from '../goals'
import { useSettings } from '../hooks'
import { addDays, isPositiveFinite, planBasis, r0, ymd } from '../nutrition'
import { buildPlan, phasePreview } from '../plan'
import { weeklyReview } from '../review'

const signed = (n: number, digits = 2) => `${n > 0 ? '+' : ''}${n.toFixed(digits)}`
const GO_LABEL = { diet: '前往飲食日誌', training: '前往訓練', body: '記錄體重', waist: '記錄腰圍' } as const

/** 回顧需要的資料與結果；首頁的小芽提示也用同一份 */
export function useWeeklyReview() {
  const today = ymd(new Date())
  const settings = useSettings()
  const since = addDays(today, -45)
  const data = useLiveQuery(async () => {
    const [history, bodyLogs, mealLogs, marks, sessions, cardio, exercises] = await Promise.all([
      db.goalHistory.toArray(),
      db.bodyLogs.toArray(),
      db.mealLogs.where('date').aboveOrEqual(since).toArray(),
      db.dayMarks.toArray(),
      db.sessions.where('date').aboveOrEqual(since).toArray(),
      db.cardioLogs.where('date').aboveOrEqual(since).toArray(),
      db.exercises.toArray(),
    ])
    return { history, bodyLogs, mealLogs, marks, sessions, cardio, exercises }
  }, [since])
  return { today, settings, data, review: data ? weeklyReview({ today, settings, ...data }) : null }
}

/** 首頁的每週回顧：把一週的執行情況和體重趨勢放在一起，給一個結論。只給建議，不會自己改計畫。 */
export default function WeeklyReview({ weekly, open, onToggle, onNavigate }: {
  weekly: ReturnType<typeof useWeeklyReview>
  open: boolean
  onToggle: () => void
  onNavigate: (tab: 'diet' | 'training' | 'body', intent?: string) => void
}) {
  const { today, settings, data, review } = weekly
  const [confirming, setConfirming] = useState(false)
  const [msg, setMsg] = useState('')

  if (!data || !review) return null
  const r = review

  // 轉為維持：熱量調回每日消耗，營養素依目前體重重算
  const { latest, count7 } = r.weight
  const weight = planBasis(data.bodyLogs, today).weight
  const showEnergy = r.goTo === 'body' && r.verdict !== 'need-weight'
  const age = settings.birthYear ? new Date().getFullYear() - settings.birthYear : undefined
  const plan =
    weight != null && settings.sex && age && settings.heightCm
      ? buildPlan({ sex: settings.sex, age, heightCm: settings.heightCm, weight, tdee: settings.tdee, goalType: 'weight', targetWeight: weight, pace: 'gentle', hold: true })
      : null
  const next = plan?.ok
    ? { kcal: plan.kcal, protein: plan.protein, carbs: plan.carbs, fat: plan.fat }
    : {
        kcal: settings.tdee, protein: settings.proteinGoal, fat: settings.fatGoal,
        carbs: Math.max(0, Math.round((settings.tdee - settings.proteinGoal * 4 - settings.fatGoal * 9) / 4)),
      }

  const canSwitch = r.verdict === 'reached' && count7 > 0 && isPositiveFinite(settings.tdee) && isPositiveFinite(next.kcal)
  async function switchToMaintain() {
    if (!canSwitch || !confirming || weight == null) return
    const targetWeight = Math.round(weight * 10) / 10
    await db.transaction('rw', db.settings, db.goalHistory, async () => {
      await addGoalRecord({
        date: today, kcalGoal: next.kcal, proteinGoal: next.protein, carbGoal: next.carbs, fatGoal: next.fat, tdee: settings.tdee,
        startWeight: weight, targetWeight, source: 'plan', kind: 'new', note: '達到目標體重，轉為維持階段',
      }, settings)
      await db.settings.update('main', {
        kcalGoal: next.kcal, proteinGoal: next.protein, carbGoal: next.carbs, fatGoal: next.fat,
        phase: 'maintain', goalType: 'weight', targetWeight, planStartDate: today, planStartWeight: weight, calDeferUntil: undefined,
      })
    })
    setConfirming(false)
    setMsg(`已轉為維持階段：每日 ${next.kcal} kcal。`)
  }

  const recomp = settings.phase === 'recomp'
  const waistText = r.waist && !recomp ? ` · 腰圍 ${signed(r.waist.change, 1)} cm` : ''
  const facts: [label: string, value: string, sub: string][] = [
    [
      '飲食',
      r.diet.avgIntake != null ? `平均 ${r0(r.diet.avgIntake)} kcal` : '紀錄不足',
      r.diet.avgIntake != null
        ? `目標 ${r0(r.diet.goal)}（${signed(r.diet.diff!, 0)}）· 計入 ${r.diet.completeDays} / 7 天`
        : `計入 ${r.diet.completeDays} / 7 天${r.diet.partialDays ? `，${r.diet.partialDays} 天未計入` : ''}`,
    ],
    [
      '訓練',
      `肌力 ${r.training.strengthDays} / ${r.training.strengthGoal} 天`,
      `有氧 ${r0(r.training.cardioMinutes)}${r.training.cardioGoal ? ` / ${r.training.cardioGoal}` : ''} 分鐘`,
    ],
    [
      '體重',
      r.weight.perWeek != null ? `每週 ${signed(r.weight.perWeek)} kg` : '紀錄不足',
      [
        `近 21 天 ${r.weight.weighs} 筆`,
        r.weight.perWeek != null && r.weight.expectedPerWeek != null && `預期 ${signed(r.weight.expectedPerWeek)} kg`,
        latest && `最近量測 ${latest.date}`,
        `近 7 天 ${count7} 筆${r.weight.avg7 != null ? `，平均 ${r.weight.avg7.toFixed(1)} kg` : ''}${waistText}`,
      ].filter(Boolean).join(' · '),
    ],
    ...(recomp ? [[
      '腰圍',
      r.waist ? `${signed(r.waist.change, 1)} cm` : '紀錄不足',
      r.waist ? `近 28 天 ${r.waist.from.toFixed(1)} → ${r.waist.to.toFixed(1)} cm` : '近 28 天至少量兩次、相隔 10 天以上',
    ] satisfies [string, string, string]] : []),
    [
      '肌力表現',
      r.strength.compared ? (r.strength.dropped.length ? `${r.strength.dropped.length} 個動作下滑` : r.strength.state === 'down' ? '略為下滑' : '持平或進步') : '還無法比較',
      r.strength.compared
        ? r.strength.dropped.length
          ? r.strength.dropped.slice(0, 2).map((d) => `${d.name} −${d.pct}%`).join('、')
          : `比較了 ${r.strength.compared} 個動作`
        : '同一個動作要隔兩週以上各做過一次',
    ],
  ]

  return (
    <section id="weekly-review" className="card home-sticker-card review-card home-fold" aria-label="每週回顧">
      <h2 id="review-title">
        <button type="button" className="home-fold-toggle" aria-label={open ? '收合每週回顧' : '展開每週回顧'}
          aria-expanded={open} aria-controls="weekly-detail"
          onClick={() => { setConfirming(false); onToggle() }}>
          <span className="grow">每週回顧</span>
          <span className="num">{r.from.slice(5)} – {r.to.slice(5)}</span>
        </button>
      </h2>
      {!open && <p className="review-headline">{r.headline}</p>}
      {msg && <p key={msg} className="plan-applied" role="status">✓ {msg}</p>}
      <div id="weekly-detail" hidden={!open}>
        <p className={`review-verdict review-${r.verdict}`}>
          <strong>{r.headline}</strong>
          <span>{r.detail}</span>
        </p>
        <dl className="review-facts">
          {facts.map(([label, value, sub]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd><strong>{value}</strong><span>{sub}</span></dd>
            </div>
          ))}
        </dl>

        {canSwitch && latest && weight != null && (
          confirming ? (
            <div className="adjust-preview">
              <h3>轉為維持階段</h3>
              <p>{phasePreview(today, weight, weight)}</p>
              <ul className="list">
                {([
                  ['每日熱量目標', settings.kcalGoal, next.kcal, 'kcal'],
                  ['蛋白質', settings.proteinGoal, next.protein, 'g'],
                  ['碳水', settings.carbGoal, next.carbs, 'g'],
                  ['脂肪', settings.fatGoal, next.fat, 'g'],
                ] as const).map(([label, from, to, unit]) => (
                  <li key={label}>
                    <span className="grow">{label}</span>
                    <span className="num">{from} → <strong>{to}</strong> {unit}</span>
                  </li>
                ))}
              </ul>
              <p className="note">
                熱量調回目前採用的每日消耗 {settings.tdee} kcal。之後回顧會改看體重是否穩定；剛調高熱量的頭一兩週，體重因為水分和食物量上升 0.5–1 kg 是正常的。
              </p>
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn grow" onClick={() => setConfirming(false)}>先不要</button>
                <button className="btn primary grow" onClick={switchToMaintain}>確認轉為維持</button>
              </div>
            </div>
          ) : (
            <button className="btn primary block" style={{ marginTop: 10 }} onClick={() => { setConfirming(true); setMsg('') }}>預覽維持階段的計畫</button>
          )
        )}
        {r.goTo && r.verdict !== 'reached' && (
          <button className="btn block" style={{ marginTop: 10 }}
            onClick={() => r.goTo === 'body' || r.goTo === 'waist' ? onNavigate('body', showEnergy ? 'energy' : 'measure') : onNavigate(r.goTo!)}
          >{showEnergy ? '前往能量分析' : GO_LABEL[r.goTo]}</button>
        )}
        {r.planChanged && <p className="note">這段期間在 {r.planChanged.slice(5)} 調整過計畫：飲食照每天當時的目標比，運動以調整後的為準。</p>}
        {r.changedToday && <p className="note">今天調整的計畫從今天起算，不影響這次的飲食與運動回顧。</p>}
        <p className="note">回顧只提供建議，不會自己更改計畫。飲食和運動看到昨天為止的 7 天，體重{recomp ? '看最近 21 天、腰圍看最近 28 天' : '和腰圍看最近 21 天'}的趨勢。</p>
      </div>
    </section>
  )
}
