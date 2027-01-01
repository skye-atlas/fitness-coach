import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { Seg, Stat } from '../components'
import { db, type Settings } from '../db'
import { addGoalRecord, goalRecordLabel, goalSource, tdeeSourceLabel } from '../goals'
import { KCAL_PER_KG, planBasis, r0, r1, recentWeight, ymd } from '../nutrition'
import {
  ACTIVITY, bmi, bmr, buildPlan, estimateTdee, exerciseNotes, FAT_KCAL_SHARE, FAT_PER_KG, MAX_DEFICIT, MIN_BODY_FAT, PACE, phasePreview, PROTEIN_PER_KG,
  type Activity, type GoalType, type Pace, type Sex,
} from '../plan'
import './plan-layout.css'

/** 計畫的方向；settings.phase 沒有值時視為減脂 */
type Mode = NonNullable<Settings['phase']>
const HOLD_LABEL = { maintain: '維持體重', recomp: '體態重組' } as const

function PlanNumbers({ kcal, tdee, protein, carbs, fat }: {
  kcal: number; tdee: number; protein: number; carbs: number; fat: number
}) {
  return (
    <div className="plan-numbers">
      <div className="grid2 plan-energy">
        <Stat label="每日攝取目標" value={r0(kcal)} unit="kcal" />
        <Stat label="每日消耗估算" value={r0(tdee)} unit="kcal" />
      </div>
      <div className="grid3 plan-macros">
        <Stat label="蛋白質" value={r0(protein)} unit="g" />
        <Stat label="碳水" value={r0(carbs)} unit="g" />
        <Stat label="脂肪" value={r0(fat)} unit="g" />
      </div>
    </div>
  )
}

/** 設定頁的「個人資料」與「目前計畫」：使用者給目標，熱量與營養素由 plan.ts 推算 */
export default function GoalPlanner({ settings }: { settings: Settings }) {
  const today = ymd(new Date())
  const bodyLogs = useLiveQuery(() => db.bodyLogs.orderBy('date').reverse().toArray(), []) ?? []
  const history = useLiveQuery(() => db.goalHistory.orderBy('date').reverse().toArray(), []) ?? []
  const { latest } = recentWeight(bodyLogs, today)
  const latestBodyFat = bodyLogs.find((l) => l.date <= today && l.bodyFat != null)?.bodyFat
  // 規劃一律用近期平均，單次量測的起伏不會讓目標跟著跳
  const basis = planBasis(bodyLogs, today)
  const { weight, bodyFat } = basis
  const source = goalSource(settings, history)
  // history 由新到舊；手動改過或校正過就不再是這份計算基準
  const current = history.filter((h) => h.source !== 'workout').reduce<typeof history[number] | undefined>((a, h) => (!a || h.date > a.date || (h.date === a.date && h.id > a.id) ? h : a), undefined)
  const planNote = current?.source === 'plan' ? current.note : undefined

  const [planning, setPlanning] = useState(false)
  const [goalType, setGoalType] = useState<GoalType>(settings.goalType ?? 'weight')
  // 維持體重與體態重組：不需要目標體重，熱量等於每日消耗
  const [mode, setMode] = useState<Mode>(settings.phase ?? 'cut')
  const hold = mode === 'cut' ? null : mode
  const phaseChanged = !!settings.planStartDate && (settings.phase ?? 'cut') !== mode
  const [target, setTarget] = useState('')
  const [pace, setPace] = useState<Pace>(settings.pace ?? 'gentle')
  const [tdeeMode, setTdeeMode] = useState<'estimate' | 'current'>(settings.tdeeSource === 'calibrated' ? 'current' : 'estimate')
  const [strength, setStrength] = useState(settings.weeklyWorkoutGoal)
  const [cardio, setCardio] = useState(settings.weeklyCardioMinutes ?? 60)
  const [msg, setMsg] = useState('')
  const planCard = useRef<HTMLElement>(null)
  const profileCard = useRef<HTMLElement>(null)
  const [profileExpanded, setProfileExpanded] = useState<boolean>()

  // 個人資料按欄更新，避免連續輸入時以尚未重新讀到的設定覆寫上一欄。
  const save = (patch: Partial<Settings>) => db.settings.update('main', patch)
  const { sex, activity } = settings
  const [yearDraft, setYearDraft] = useState<string>()
  const [heightDraft, setHeightDraft] = useState<string>()
  const year = yearDraft ?? String(settings.birthYear ?? '')
  const height = heightDraft ?? String(settings.heightCm ?? '')
  const currentYear = new Date().getFullYear()
  const birthYear = year === '' ? undefined : Number(year)
  const heightCm = height === '' ? undefined : Number(height)
  const badYear = birthYear != null && !(Number.isInteger(birthYear) && birthYear >= 1920 && birthYear <= currentYear)
  const badHeight = heightCm != null && !(heightCm >= 120 && heightCm <= 220)
  const age = birthYear && !badYear ? currentYear - birthYear : undefined
  const profileDone = !!(sex && age && age >= 15 && age <= 100 && heightCm && !badHeight && activity)
  const hasPlan = !!settings.planStartDate
  const profileOpen = profileExpanded ?? (!hasPlan || !profileDone)
  const estimate = profileDone && weight != null ? estimateTdee(sex!, age!, heightCm!, weight, activity!) : null
  const tdee = tdeeMode === 'estimate' && estimate ? estimate.value : settings.tdee

  const targetNum = Number(target)
  // 重組的目標體脂率是選填的長期參考，不影響熱量
  const refBodyFat = mode === 'recomp' && target.trim() !== '' ? targetNum : undefined
  const minBodyFat = MIN_BODY_FAT[sex ?? 'female']
  const badRef = refBodyFat != null && !(refBodyFat >= minBodyFat && refBodyFat < 100)
  const plan =
    profileDone && weight != null && hold
      ? badRef ? null
      : buildPlan({ sex: sex!, age: age!, heightCm: heightCm!, weight, bodyFat, tdee, goalType: 'weight', pace, targetWeight: weight, hold: true })
      : profileDone && weight != null && target.trim() !== '' && targetNum > 0
        ? buildPlan({
            sex: sex!, age: age!, heightCm: heightCm!, weight, bodyFat, tdee, goalType, pace,
            targetWeight: goalType === 'weight' ? targetNum : undefined,
            targetBodyFat: goalType === 'bodyFat' ? targetNum : undefined,
          })
        : null

  // 另一個減脂速度的結果，放在試算結果裡對照
  const otherPace: Pace = pace === 'gentle' ? 'standard' : 'gentle'
  const otherPlan =
    plan?.ok && plan.deficit > 0 && profileDone && weight != null
      ? buildPlan({
          sex: sex!, age: age!, heightCm: heightCm!, weight, bodyFat, tdee, goalType, pace: otherPace,
          targetWeight: goalType === 'weight' ? targetNum : undefined,
          targetBodyFat: goalType === 'bodyFat' ? targetNum : undefined,
        })
      : null
  const losing = plan?.ok ? plan.deficit > 0 : weight != null && targetNum > 0 && goalType === 'weight' && targetNum < weight
  const exNotes = exerciseNotes(activity, strength, cardio, losing)

  function openPlanner() {
    setGoalType(settings.goalType ?? 'weight')
    setMode(settings.phase ?? 'cut')
    setTarget(
      settings.goalType === 'bodyFat' ? String(settings.targetBodyFat) : settings.targetWeight ? String(settings.targetWeight) : '',
    )
    // 每次打開都重新帶入現行計畫：表單第一次建立時設定還沒讀完，留著初始值會把原本的安排蓋成預設值
    setPace(settings.pace ?? 'gentle')
    setTdeeMode(settings.tdeeSource === 'calibrated' || settings.tdeeSource === 'manual' ? 'current' : 'estimate')
    setStrength(settings.weeklyWorkoutGoal)
    setCardio(settings.weeklyCardioMinutes ?? 60)
    setMsg('')
    setPlanning(true)
  }

  /**
   * @param choice new：開始新階段，起始日與起始體重從今天重新起算；adjust：調整目前計畫，里程碑的進度延續
   */
  async function apply(choice: 'new' | 'adjust') {
    if (!plan?.ok || weight == null) return
    const kind = phaseChanged ? 'new' : choice
    const targetWeight = mode === 'recomp' ? undefined : Math.round(plan.targetWeight * 10) / 10
    const targetBodyFat = refBodyFat ?? plan.targetBodyFat
    const note = [hold && HOLD_LABEL[hold], `依${basis.text}計算`].filter(Boolean).join('。')
    await db.transaction('rw', db.settings, db.goalHistory, async () => {
      await save({
        kcalGoal: plan.kcal, proteinGoal: plan.protein, carbGoal: plan.carbs, fatGoal: plan.fat,
        tdee, tdeeSource: tdeeMode === 'estimate' ? 'estimate' : settings.tdeeSource,
        goalType: refBodyFat != null ? 'bodyFat' : hold ? 'weight' : goalType, phase: mode,
        pace, targetWeight, targetBodyFat: targetBodyFat ?? settings.targetBodyFat,
        weeklyWorkoutGoal: strength, weeklyCardioMinutes: cardio,
        ...(kind === 'new' ? { planStartDate: today, planStartWeight: weight, calDeferUntil: undefined } : {}),
      })
      await addGoalRecord({
        date: today, kcalGoal: plan.kcal, proteinGoal: plan.protein, carbGoal: plan.carbs, fatGoal: plan.fat,
        tdee, startWeight: kind === 'new' ? weight : (settings.planStartWeight ?? weight), targetWeight: targetWeight ?? 0,
        targetBodyFat, source: 'plan', kind, weeklyWorkoutGoal: strength, weeklyCardioMinutes: cardio, note,
      }, settings)
    })
    setPlanning(false)
    setProfileExpanded(false)
    setMsg(kind === 'new'
      ? `新階段從今天開始：每日 ${plan.kcal} kcal，${hold ? `起始體重 ${r1(weight)} kg` : `里程碑從 ${r1(weight)} kg 重新起算`}。`
      : `計畫已調整：每日 ${plan.kcal} kcal，原本的起始日與進度保留。`)
    // 規劃表單收起後頁面會變短，原本的位置會停在不相干的地方；捲回這張卡片，才看得到套用的結果
    requestAnimationFrame(() => planCard.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }

  // 套用前列出和現行計畫不同的地方，避免不小心改到沒打算改的項目
  const goalText = (m: Mode, type: GoalType, kg: number, bf?: number) =>
    m === 'recomp' ? `體態重組${type === 'bodyFat' && bf ? `（參考體脂 ${bf}%）` : ''}` : m === 'maintain' ? `維持 ${r1(kg)} kg` : `${r1(kg)} kg${type === 'bodyFat' && bf ? `（體脂 ${bf}%）` : ''}`
  const diff: [label: string, from: string, to: string][] = plan?.ok && settings.planStartDate
    ? ([
        ['目標', goalText(settings.phase ?? 'cut', settings.goalType ?? 'weight', settings.targetWeight ?? 0, settings.targetBodyFat), goalText(mode, refBodyFat != null ? 'bodyFat' : hold ? 'weight' : goalType, plan.targetWeight, refBodyFat ?? plan.targetBodyFat)],
        ...(hold || (settings.phase ?? 'cut') !== 'cut' ? [] : [['減脂速度', PACE[settings.pace ?? 'gentle'].label, PACE[pace].label]]),
        ['每日消耗', `${settings.tdee} kcal`, `${tdee} kcal`],
        ['每日熱量', `${settings.kcalGoal} kcal`, `${plan.kcal} kcal`],
        ['蛋白質', `${settings.proteinGoal} g`, `${plan.protein} g`],
        ['碳水', `${settings.carbGoal} g`, `${plan.carbs} g`],
        ['脂肪', `${settings.fatGoal} g`, `${plan.fat} g`],
        ['每週肌力', `${settings.weeklyWorkoutGoal} 天`, `${strength} 天`],
        ['每週有氧', settings.weeklyCardioMinutes == null ? '未設定' : `${settings.weeklyCardioMinutes} 分鐘`, `${cardio} 分鐘`],
      ] as [string, string, string][]).filter(([, a, b]) => a !== b)
    : []
  /** 下拉選單要包含目前的值，否則手動設過的數字會顯示成別的選項 */
  const withCurrent = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b))

  // 目前計畫的理論達成時間：用最新體重重算
  const curDeficit = settings.tdee - settings.kcalGoal
  const curWeeks =
    weight != null && settings.targetWeight && weight - settings.targetWeight > 0.2 && curDeficit > 0
      ? Math.ceil(((weight - settings.targetWeight) * KCAL_PER_KG) / (curDeficit * 7))
      : null

  const profile = (
    <section ref={profileCard} className="card profile-card" aria-label="個人資料">
      <h2>
        <button className="home-fold-toggle" type="button" aria-expanded={profileOpen}
          aria-controls="profile-fields" onClick={() => setProfileExpanded(!profileOpen)}>
          <span className="grow">個人資料</span>
          {!profileOpen && activity && <small>{ACTIVITY[activity].label}</small>}
        </button>
      </h2>
      <div id="profile-fields" hidden={!profileOpen} onFocus={() => setProfileExpanded(true)}>
        <div className="grid2">
          <label className="field">
            性別
            <select value={sex ?? ''} onChange={(e) => save({ sex: (e.target.value || undefined) as Sex | undefined })}>
              <option value="">請選擇</option>
              <option value="female">女性</option>
              <option value="male">男性</option>
            </select>
          </label>
          <label className="field">
            出生年（西元）
            <input
              type="number" inputMode="numeric" placeholder="例：1996" min={1920} max={currentYear}
              value={year} aria-invalid={badYear} onChange={e => setYearDraft(e.target.value)}
              onBlur={e => {
                if (!badYear && !e.target.validity.badInput && birthYear !== settings.birthYear) void save({ birthYear })
              }}
            />
          </label>
          <label className="field">
            身高 cm
            <input
              type="number" inputMode="decimal" placeholder="例：162" min={120} max={220} step="any"
              value={height} aria-invalid={badHeight} onChange={e => setHeightDraft(e.target.value)}
              onBlur={e => {
                if (!badHeight && !e.target.validity.badInput && heightCm !== settings.heightCm) void save({ heightCm })
              }}
            />
          </label>
          <label className="field">
            日常活動量
            <select value={activity ?? ''} onChange={(e) => save({ activity: (e.target.value || undefined) as Activity | undefined })}>
              <option value="">請選擇</option>
              {(Object.keys(ACTIVITY) as Activity[]).map((k) => <option key={k} value={k}>{ACTIVITY[k].label}</option>)}
            </select>
          </label>
        </div>
        {(badYear || badHeight) && <p role="alert" className="planner-error">
          {badYear && `出生年請填 1920 到 ${currentYear} 之間的整數。`}{badHeight && '身高請填 120 到 220 cm。'}超出範圍的欄位尚未儲存。
        </p>}
        {activity && <p className="note">{ACTIVITY[activity].hint}。</p>}
        {latest?.weight == null
          ? <p className="note">到「體態」記下體重後，就能規劃目標。</p>
          : <details className="plan-disclosure">
              <summary>查看規劃依據{heightCm && !badHeight ? <span className="muted">BMI {r1(bmi(heightCm, latest.weight))}</span> : null}</summary>
              <p>最近體重 {r1(latest.weight)} kg{latestBodyFat != null && `、體脂率 ${r1(latestBodyFat)}%`}，可到「體態」更新。</p>
              <p>規劃目標時採用{basis.text}。</p>
            </details>}
      </div>
    </section>
  )

  return (
    <>
      {!hasPlan && profile}
      <section ref={planCard} className="card plan-card" aria-label="目前計畫" style={planning ? { borderColor: 'var(--accent)' } : undefined}>
        <h2>目前計畫</h2>
        {msg && <p key={msg} className="plan-applied" role="status">✓ {msg}</p>}
        {settings.planStartDate ? (
          <p className="plan-target">
            {settings.phase === 'recomp' ? (
              <><strong>體態重組</strong>
                {settings.goalType === 'bodyFat' && <span className="muted">長期參考體脂率 {settings.targetBodyFat}%</span>}</>
            ) : settings.phase !== 'maintain' && settings.goalType === 'bodyFat' ? (
              <><strong>目標體脂率 {settings.targetBodyFat}%</strong>
                {settings.targetWeight != null && <span className="muted">推算體重 {r1(settings.targetWeight)} kg</span>}</>
            ) : (
              <strong>{settings.phase === 'maintain' ? '維持體重' : '目標'}{settings.targetWeight != null && ` ${r1(settings.targetWeight)} kg`}</strong>
            )}
          </p>
        ) : (
          <p className="muted">{source.isDefault ? '目前用的是預設數值，還沒有依你的個人資料規劃。' : '尚未建立階段計畫。'}</p>
        )}
        <PlanNumbers kcal={settings.kcalGoal} tdee={settings.tdee} protein={settings.proteinGoal} carbs={settings.carbGoal} fat={settings.fatGoal} />
        <div className="grid2 plan-training">
          <Stat label="每週重訓" value={String(settings.weeklyWorkoutGoal)} unit="天" />
          <Stat label="每週有氧" value={settings.weeklyCardioMinutes != null ? String(settings.weeklyCardioMinutes) : '未設定'} unit={settings.weeklyCardioMinutes != null ? '分鐘' : undefined} />
        </div>
        <details className="plan-disclosure">
          <summary>查看計畫詳情</summary>
          {settings.planStartDate && <p>本階段從 {settings.planStartDate} 開始{settings.planStartWeight != null && `，起始體重 ${r1(settings.planStartWeight)} kg`}。</p>}
          {settings.phase !== 'maintain' && curWeeks != null && <p>依最近體重估算，理論達成時間約 {curWeeks} 週。</p>}
          <p>數值來源：{source.label}</p>
          {planNote && <p>計算基準：{planNote}。</p>}
          <p>每日消耗來自{tdeeSourceLabel(settings)}。</p>
        </details>

        {!planning ? (
          <button className="btn primary block" onClick={openPlanner}>
            {settings.planStartDate ? '重新規劃目標' : '開始規劃目標'}
          </button>
        ) : (
          <div className="planner">
            <h3>規劃目標</h3>
            {!profileDone && <button type="button" className="btn block" onClick={() => {
              setProfileExpanded(true)
              requestAnimationFrame(() => {
                profileCard.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
                profileCard.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
              })
            }}>填寫個人資料</button>}
            {weight == null && <p className="note" role="status">請先到「體態」頁記錄一筆體重。</p>}

            <div className="plan-modes"><Seg
              value={hold ?? goalType}
              onChange={(v) => {
                if (v === 'maintain' || v === 'recomp') setMode(v)
                else { setMode('cut'); setGoalType(v) }
                setTarget('')
              }}
              options={[
                { value: 'recomp', label: '體態重組' }, { value: 'weight', label: '目標體重' },
                { value: 'bodyFat', label: '目標體脂率' }, { value: 'maintain', label: '維持體重' },
              ]}
            /></div>
            {mode === 'recomp' && <>
              <p className="note">體態重組：熱量等於每日消耗，不設目標體重。成效看腰圍和肌力，體重持平或微幅上升都正常。適合體重正常、想增肌減脂的人。</p>
              <label className="field">
                目標體脂率 %（選填，長期參考）
                <input type="number" inputMode="decimal" step="0.1" value={target} aria-invalid={badRef} onChange={(e) => setTarget(e.target.value)} />
              </label>
              {badRef && <p className="planner-error" role="alert">目標體脂率請填 {minBodyFat}% 以上、小於 100%，或留空。</p>}
              <p className="note">每週固定時間量一次腰圍，才能判斷有沒有進展。</p>
            </>}
            {mode === 'maintain' && <p className="note">維持體重：熱量等於每日消耗，不設赤字。蛋白質與脂肪仍依體重計算。</p>}
            {!hold && <>
            <label className="field">
              {goalType === 'weight' ? '目標體重 kg' : `目標體脂率 %（不低於 ${MIN_BODY_FAT[sex ?? 'female']}%）`}
              <input type="number" inputMode="decimal" step="0.1" value={target} onChange={(e) => setTarget(e.target.value)} />
            </label>
            {goalType === 'bodyFat' && <p className="note">家用體脂計誤差可達數個百分點。進度會以推算出的目標體重和 7 日平均體重追蹤，體脂率只當參考。</p>}

            <h3>減脂速度</h3>
            <Seg value={pace} onChange={setPace} options={(Object.keys(PACE) as Pace[]).map((k) => ({ value: k, label: PACE[k].label }))} />
            <p className="note">{PACE[pace].hint}。熱量不會低於基礎代謝，赤字也不超過每日消耗的兩成。</p>
            </>}

            <h3>每日消耗（TDEE）</h3>
            <Seg
              value={tdeeMode}
              onChange={setTdeeMode}
              options={[
                { value: 'estimate', label: estimate ? `公式估算 ${estimate.value}` : '公式估算' },
                { value: 'current', label: `沿用目前 ${settings.tdee}` },
              ]}
            />
            {tdeeMode === 'estimate' && estimate && (
              <p className="note">
                公式估算約 {estimate.value} kcal，合理範圍 {estimate.low}–{estimate.high}。這只是起始值；累積兩到四週的體重與飲食紀錄後，到體態頁的「能量分析」依紀錄校正。
              </p>
            )}

            <h3>運動安排</h3>
            <div className="grid2">
              <label className="field">
                每週肌力訓練
                <select value={strength} onChange={(e) => setStrength(Number(e.target.value))}>
                  {withCurrent([1, 2, 3, 4, 5], strength).map((n) => <option key={n} value={n}>{n} 天</option>)}
                </select>
              </label>
              <label className="field">
                每週有氧
                <select value={cardio} onChange={(e) => setCardio(Number(e.target.value))}>
                  {withCurrent([0, 30, 60, 90, 120, 150], cardio).map((n) => <option key={n} value={n}>{n} 分鐘</option>)}
                </select>
              </label>
            </div>
            <p className="note">日常活動量已包含運動。這裡只設定每週目標，不會再加回運動消耗。</p>
            {exNotes.length > 0 && (
              <ul className="manual-warn" role="status">{exNotes.map((n) => <li key={n}>{n}</li>)}</ul>
            )}

            {plan && !plan.ok && <p className="planner-error" role="alert">{plan.error}</p>}
            {plan?.ok && (
              <div className="planner-result" role="status">
                <h3>試算結果</h3>
                <PlanNumbers kcal={plan.kcal} tdee={tdee} protein={plan.protein} carbs={plan.carbs} fat={plan.fat} />
                {!hold && <div className="grid3 plan-projection">
                  <Stat label="目標體重" value={r1(plan.targetWeight)} unit="kg" />
                  <Stat label="每日赤字" value={r0(plan.deficit)} unit="kcal" />
                  <Stat label="理論時間" value={plan.weeks != null ? `約 ${plan.weeks}` : '—'} unit={plan.weeks != null ? '週' : undefined} />
                </div>}
                {sex && age && heightCm && weight != null && (
                  <p className="note">基礎代謝約 {r0(bmr(sex, age, heightCm, weight))} kcal{!hold && ` · 每週約減 ${plan.kgPerWeek.toFixed(2)} kg`}</p>
                )}
                {otherPlan?.ok && (
                  <p className="planner-compare">
                    {otherPlan.kcal === plan.kcal
                      ? `改選「${PACE[otherPace].label}」結果相同：熱量已經在基礎代謝的下限，不能再低。`
                      : `改選「${PACE[otherPace].label}」：每日 ${otherPlan.kcal} kcal（每天${otherPlan.kcal < plan.kcal ? '少' : '多'}吃 ${Math.abs(otherPlan.kcal - plan.kcal)} kcal），${otherPlan.weeks != null ? `約 ${otherPlan.weeks} 週` : '時間無法估算'}${plan.weeks != null && otherPlan.weeks != null ? `，${otherPlan.weeks < plan.weeks ? '快' : '慢'} ${Math.abs(otherPlan.weeks - plan.weeks)} 週` : ''}。`}
                  </p>
                )}
                <ul className="planner-notes">{plan.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                {sex && age && heightCm && weight != null && (
                  <details className="planner-how">
                    <summary>這些數字是怎麼算的</summary>
                    <ol>
                      <li>
                        <strong>基礎代謝</strong>（Mifflin-St Jeor 公式）：10 × {r1(weight)} kg + 6.25 × {heightCm} cm − 5 × {age} 歲 {sex === 'male' ? '+ 5' : '− 161'} = {r0(bmr(sex, age, heightCm, weight))} kcal
                      </li>
                      <li>
                        <strong>每日消耗</strong>：
                        {tdeeMode === 'estimate' && activity
                          ? `基礎代謝 × 活動係數 ${ACTIVITY[activity].factor}（${ACTIVITY[activity].label}）≈ ${tdee} kcal。公式對個人的誤差約 ±10%。`
                          : `沿用目前設定的 ${tdee} kcal（${tdeeSourceLabel(settings)}）。`}
                      </li>
                      <li>
                        <strong>每日熱量</strong>：
                        {plan.deficit > 0
                          ? `每日消耗 × (1 − ${Math.round(PACE[pace].deficit * 100)}%) = ${r0(tdee * (1 - PACE[pace].deficit))} kcal${plan.kcal > Math.round(tdee * (1 - PACE[pace].deficit) / 10) * 10 ? `，低於基礎代謝，所以調高到 ${plan.kcal} kcal` : `，取整數為 ${plan.kcal} kcal`}。`
                          : `不需要赤字，等於每日消耗 ${plan.kcal} kcal。`}
                      </li>
                      <li><strong>蛋白質</strong>：體重 × {PROTEIN_PER_KG} g = {r0(weight * PROTEIN_PER_KG)} g，取 5 的倍數為 {plan.protein} g</li>
                      <li>
                        <strong>脂肪</strong>：取「體重 × {FAT_PER_KG} g」（{r0(weight * FAT_PER_KG)} g）和「熱量的 {Math.round(FAT_KCAL_SHARE * 100)}%」（{r0((plan.kcal * FAT_KCAL_SHARE) / 9)} g）中較高的，為 {plan.fat} g
                      </li>
                      <li><strong>碳水</strong>：剩下的熱量 ÷ 4 = ({plan.kcal} − {plan.protein} × 4 − {plan.fat} × 9) ÷ 4 = {plan.carbs} g</li>
                      {plan.weeks != null && (
                        <li>
                          <strong>理論時間</strong>：要減 {r1(weight - plan.targetWeight)} kg × {KCAL_PER_KG} kcal ÷ (每日赤字 {r0(plan.deficit)} × 7) ≈ {plan.weeks} 週
                        </li>
                      )}
                    </ol>
                    <p>
                      限制：熱量不低於基礎代謝、赤字不超過每日消耗的 {Math.round(MAX_DEFICIT * 100)}%、目標體脂率不低於 {MIN_BODY_FAT[sex]}%、目標體重的 BMI 不低於 18.5。
                      這些是 App 採用的保守規則，不是醫療建議；懷孕、哺乳、未成年或有慢性病時，請以醫師或營養師的建議為準。
                    </p>
                  </details>
                )}
              </div>
            )}

            {!plan?.ok && (
              <p className="note" role="status">
                {!profileDone ? '請先填完個人資料。'
                  : weight == null ? '還不能套用：請先到「體態」頁記錄一筆體重。'
                  : hold && !plan ? '還不能套用：請修正目標體脂率，或留空。'
                  : !plan ? `還不能套用：請輸入${goalType === 'weight' ? '目標體重' : '目標體脂率'}。`
                  : '還不能套用：請依上方的說明調整目標。'}
              </p>
            )}
            {plan?.ok && settings.planStartDate && (
              <div className="adjust-preview">
                <h3>和目前計畫的差異</h3>
                {diff.length ? (
                  <ul className="list">
                    {diff.map(([label, from, to]) => (
                      <li key={label}><span className="grow">{label}</span><span className="num">{from} → <strong>{to}</strong></span></li>
                    ))}
                  </ul>
                ) : <p className="note">和目前計畫相同，沒有變動。</p>}
                {diff.length > 0 && <p className="note">沒列出的項目維持不變。</p>}
              </div>
            )}
            {plan?.ok && weight != null && (
              <p className="note">{settings.planStartDate && !phaseChanged ? '若選「開始新階段」，' : ''}{phasePreview(today, weight, mode === 'recomp' ? undefined : plan.targetWeight)}</p>
            )}
            {settings.planStartDate ? (
              <>
                <p className="note">{phaseChanged
                  ? '切換計畫類型時會開始新階段，先前的紀錄仍會保留。'
                  : `「調整目前計畫」保留 ${settings.planStartDate} 起的進度。「開始新階段」會重新計算里程碑。`}</p>
                <div className="row" style={{ marginTop: 8 }}>
                  <button className={phaseChanged ? 'btn primary grow' : 'btn grow'} disabled={!plan?.ok} onClick={() => apply('new')}>開始新階段</button>
                  {!phaseChanged && <button className="btn primary grow" disabled={!plan?.ok} onClick={() => apply('adjust')}>調整目前計畫</button>}
                </div>
                <button className="btn block" style={{ marginTop: 8 }} onClick={() => setPlanning(false)}>取消</button>
              </>
            ) : (
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn grow" onClick={() => setPlanning(false)}>取消</button>
                <button className="btn primary grow" disabled={!plan?.ok} onClick={() => apply('new')}>套用這份計畫</button>
              </div>
            )}
          </div>
        )}
      </section>

      {hasPlan && profile}
      {history.length > 0 && (
        <details className="card">
          <summary>目標歷史（{history.length} 筆）</summary>
          <ul className="list">
            {history.map((h) => (
              <li key={h.id}>
                <div className="grow">
                  <strong>{h.source === 'baseline' ? '最初的設定' : `${h.date} 起 · ${goalRecordLabel(h)}`}</strong>
                  <div className="sub">
                    {h.targetWeight > 0 && h.startWeight > 0 ? `${r1(h.startWeight)} → ${r1(h.targetWeight)} kg${h.targetBodyFat != null ? `（體脂 ${h.targetBodyFat}%）` : ''} · ` : ''}每日消耗 {h.tdee}
                    {h.weeklyWorkoutGoal != null && <><br />每週肌力 {h.weeklyWorkoutGoal} 天{h.weeklyCardioMinutes != null && ` · 有氧 ${h.weeklyCardioMinutes} 分鐘`}</>}
                    {h.note && <><br />{h.note}</>}
                  </div>
                </div>
                <span className="num" style={{ textAlign: 'right' }}>
                  {h.kcalGoal} kcal
                  <div className="sub">蛋白 {h.proteinGoal} · 碳水 {h.carbGoal} · 脂肪 {h.fatGoal}</div>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}
