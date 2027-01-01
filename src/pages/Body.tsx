import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { Bar, Icon, LineChart, NumInput, PageTitle, Seg, Stat, type Series } from '../components'
import { db, type BodyLog, type Settings } from '../db'
import { useLocalDay, useSettings } from '../hooks'
import { addDays, daysBetween, isPositiveFinite, KCAL_PER_KG, movingAverage, r0, r1, recentWeight, ymd } from '../nutrition'
import { milestones } from '../plan'
import Energy from './Energy'
import { useWeeklyReview } from './WeeklyReview'
import './plan-layout.css'

export default function Body({ intent }: { intent?: string }) {
  const { day: today } = useLocalDay()
  const logs = useLiveQuery(() => db.bodyLogs.where('date').belowOrEqual(today).toArray(), [today]) ?? []
  const settings = useSettings()
  const [tab, setTab] = useState<'overview' | 'energy'>(intent === 'energy' ? 'energy' : 'overview')

  return (
    <>
      <PageTitle icon="body" title="體態與目標" />
      <div className="subtabs" role="tablist">
        {([['overview', '成長總覽'], ['energy', '能量分析']] as const).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>{label}</button>
        ))}
      </div>
      {tab === 'overview' ? (
        <Overview today={today} logs={logs} settings={settings} measure={intent === 'measure'} />
      ) : (
        <>
          <Energy today={today} logs={logs} settings={settings} />
          <Simulator latest={[...logs].reverse()} settings={settings} />
        </>
      )}
    </>
  )
}

// ── 成長總覽 ─────────────────────────────────────────────

type Metric = 'weight' | 'bodyFat' | 'waist'
const METRIC: Record<Metric, { label: string; unit: string }> = {
  weight: { label: '體重', unit: 'kg' },
  bodyFat: { label: '體脂率', unit: '%' },
  waist: { label: '腰圍', unit: 'cm' },
}
const RANGES = [['30', '30 日'], ['90', '90 日'], ['all', '全部']] as const
const METRICS = Object.keys(METRIC) as Metric[]

const signed = (n: number, digits = 1) => `${n > 0 ? '+' : ''}${n.toFixed(digits)}`

function Overview({ today, logs, settings, measure }: { today: string; logs: BodyLog[]; settings: Settings; measure: boolean }) {
  const [adding, setAdding] = useState(measure)
  const [choice, setChoice] = useState<Metric>()
  const [range, setRange] = useState<(typeof RANGES)[number][0]>('90')

  // 還沒有任何紀錄：只放一張卡，直接引導記下第一筆
  if (!logs.length) {
    return (
      <section className="card body-empty">
        <h2>成長，從第一筆開始</h2>
        <p className="muted">記下今天的體重（體脂率和腰圍有量再填），之後就能在這裡看到趨勢、目標進度和每日消耗的估算。</p>
        <EntryForm today={today} logs={logs} />
      </section>
    )
  }

  // 各項取「最近一次有量到」的數值，不一定是同一天
  const newestFirst = [...logs].reverse()
  const lastDate = logs[logs.length - 1].date
  const measurements = METRICS.map(key => ({
    key, ...METRIC[key], entry: newestFirst.find(l => l[key] != null),
  }))
  const bf = measurements.find(m => m.key === 'bodyFat')?.entry
  // 脂肪量與去脂體重要用同一天的體重和體脂率算
  const comp = logs.filter((l) => l.weight != null && l.bodyFat != null).map((l) => {
    const fat = (l.weight! * l.bodyFat!) / 100
    return { date: l.date, fat, lean: l.weight! - fat }
  })
  const compNow = comp[comp.length - 1]
  const compFirst = comp[0]
  const compare = comp.length > 1

  // 里程碑：以 7 日平均體重對照計畫的起始與目標體重
  const { average: avg, count, latest: weighing } = recentWeight(logs, today, settings.planStartDate)
  const weightLabel = count === 1 ? '近期量測' : count < 7 ? '近期平均' : '7 日平均'
  const weekComplete = !settings.planStartDate || settings.planStartDate <= addDays(today, -6)
  const steps = settings.planStartWeight && settings.targetWeight ? milestones(settings.planStartWeight, settings.targetWeight, avg) : []
  const nextIdx = steps.findIndex((m) => !m.reached)
  const next = steps[nextIdx]
  const showFatGoal = settings.goalType === 'bodyFat' && settings.phase !== 'maintain'
  const cutting = (settings.phase ?? 'cut') === 'cut'
  const currentBf = bf && (!settings.planStartDate || bf.date >= settings.planStartDate) ? bf : undefined
  const waists = logs.filter((l) => l.waist != null && (!settings.planStartDate || l.date >= settings.planStartDate))

  // 先按實際量測筆數判斷是否能畫圖。單次量測搭配自己的平均值，仍然只有一筆。
  const metric = choice ?? METRICS.find(key => logs.filter(l => l[key] != null).length >= 2)
    ?? METRICS.find(key => logs.some(l => l[key] != null)) ?? 'weight'
  const from = range === 'all' ? '' : addDays(today, -(Number(range) - 1))
  const pts = logs.filter((l) => l[metric] != null && l.date >= from)
  const { label, unit } = METRIC[metric]
  const showAverage = metric === 'weight' && pts.length >= 7
  const first = pts[0]?.date ?? today
  const series: Series[] = [
    { color: showAverage ? 'var(--muted)' : 'var(--accent)', dots: true, points: pts.map((l) => ({ x: daysBetween(first, l.date), y: l[metric]! })) },
    ...(showAverage ? [{ color: 'var(--accent)', points: movingAverage(logs).filter((p) => p.date >= from).map((p) => ({ x: daysBetween(first, p.date), y: p.value })) }] : []),
  ]
  // 預期線：從計畫起始日的體重出發，照目前的熱量赤字往下，到目標體重為止（維持階段或沒有赤字時不畫）
  const deficit = settings.tdee - settings.kcalGoal
  const expected: { x: number; y: number }[] = []
  if (metric === 'weight' && pts.length >= 2 && cutting && deficit > 0 && settings.planStartDate && settings.planStartWeight) {
    const perDay = deficit / KCAL_PER_KG
    const floor = settings.targetWeight != null && settings.targetWeight < settings.planStartWeight ? settings.targetWeight : -Infinity
    const at = (d: string) => Math.max(floor, settings.planStartWeight! - perDay * daysBetween(settings.planStartDate!, d))
    const start = settings.planStartDate > first ? settings.planStartDate : first
    const end = pts[pts.length - 1].date
    if (start < end) {
      expected.push({ x: daysBetween(first, start), y: at(start) })
      // 中途到達目標體重：在那一天加一個轉折點，之後持平
      const reachDays = Number.isFinite(floor) ? Math.ceil((settings.planStartWeight - floor) / perDay) : Infinity
      const reach = Number.isFinite(reachDays) ? addDays(settings.planStartDate, reachDays) : ''
      if (reach && reach > start && reach < end) expected.push({ x: daysBetween(first, reach), y: floor })
      expected.push({ x: daysBetween(first, end), y: at(end) })
      series.push({ color: 'var(--carbs)', dashed: true, points: expected })
    }
  }
  const change = pts.length >= 2 ? pts[pts.length - 1][metric]! - pts[0][metric]! : null

  return (
    <>
      <section className="card body-hero" aria-label="最近一次測量">
        <div className="row between wrap">
          <h2>最近一次測量</h2>
          <span className="muted num">{lastDate}</span>
        </div>
        <div className="grid3 body-measures">
          {measurements.map(({ key, label, entry, unit }) => (
            <div key={key}>
              <Stat label={label} value={entry ? r1(entry[key]!) : '—'} unit={entry ? unit : undefined} />
              {entry && entry.date !== lastDate && <time className="num">{entry.date}</time>}
            </div>
          ))}
        </div>
        {logs.length === 1 && <p className="note first-measurement">首次測量已記下，再量一次相同項目就能比較。</p>}
        {compNow && (
          <>
            <div className="grid2 body-composition">
              {([['fat', '估計脂肪量'], ['lean', '估計去脂體重']] as const).map(([key, label]) => (
                <div key={key}>
                  <Stat label={label} value={r1(compNow[key])} unit="kg" />
                  {compare && <span className="muted num">{signed(compNow[key] - compFirst[key])} kg</span>}
                </div>
              ))}
            </div>
            {compNow.date !== lastDate && <p className="note num">估算採用 {compNow.date} 的同日量測。</p>}
            <details className="plan-disclosure">
              <summary>{compare && <span className="muted num">與 {compFirst.date} 相比</span>}查看估算說明</summary>
              <p>脂肪量以同一天的體重乘上體脂率估算。去脂體重包含水分、骨骼與內臟，不能單獨用來判斷肌肉量。體脂計的讀數會波動，建議參考長期變化。</p>
            </details>
          </>
        )}
        {adding ? (
          <div className="body-entry">
            <EntryForm today={today} logs={logs} focus={measure} />
            <button className="btn block" style={{ marginTop: 8 }} onClick={() => setAdding(false)}>收起</button>
          </div>
        ) : (
          <button className="btn primary block" onClick={() => setAdding(true)}>＋ 記錄或更新身體數據</button>
        )}
      </section>

      <section className="card body-progress" aria-label="目標進度">
        <h2>目標進度</h2>
        {showFatGoal && (
          <p className="body-fat-target num">
            <strong>{cutting ? '目標' : '長期參考'}體脂率 {settings.targetBodyFat}%</strong>
            <span>{currentBf ? `${currentBf.date} 測得 ${r1(currentBf.bodyFat!)}%` : '本階段尚未量測體脂率'}</span>
          </p>
        )}
        {(settings.planStartDate || settings.targetWeight != null) && (
          <p className="note">{settings.planStartDate && '本階段'}近 7 天 {count} 筆體重紀錄{!count && weighing ? `，上次量測於 ${weighing.date}。` : ''}</p>
        )}
        {settings.phase === 'recomp' ? (
          <RecompProgress average={avg} weightLabel={weightLabel} />
        ) : settings.phase === 'maintain' ? (
          <>
            <p>
              <strong>維持階段</strong>
              {settings.planStartDate && <span className="muted"> · {settings.planStartDate} 起{settings.planStartWeight != null && `，當時 ${r1(settings.planStartWeight)} kg`}</span>}
            </p>
            {weekComplete && count > 1 && avg != null && settings.planStartWeight != null ? (
              <p className="muted">{weightLabel} {r1(avg)} kg（{signed(avg - settings.planStartWeight)} kg）</p>
            ) : (
              <p className="muted">紀錄累積中，請繼續量測以比較本階段的平均體重。</p>
            )}
            <p className="note">維持階段看的是體重是否穩定。上下 1 kg 以內的起伏多半是水分，不需要調整；持續往同一個方向走兩三週，再到「能量分析」看推算值。</p>
          </>
        ) : settings.targetWeight != null ? (
          <>
            <div className="body-steps">
              <Stat label={weightLabel} value={avg == null ? '待量測' : r1(avg)} unit={avg == null ? undefined : 'kg'} />
              {next && nextIdx < steps.length - 1 && avg != null && <Stat label="下個里程碑" value={r1(next.weight)} unit="kg" />}
              <Stat label={showFatGoal ? '推算目標' : '目標體重'} value={r1(settings.targetWeight)} unit="kg" />
            </div>
            {steps.length > 0 && avg != null && (
              <>
                <Bar value={Math.max(0, settings.planStartWeight! - avg)} max={settings.planStartWeight! - settings.targetWeight} color="var(--lavender)" />
                <p className="body-step-status num">
                  <span>起始 {r1(settings.planStartWeight!)} kg</span>
                  <strong>{!next ? '已達目標體重' : `距${nextIdx === steps.length - 1 ? '目標' : '下個里程碑'}${avg - next.weight < 0.1 ? '不到 0.1' : ' ' + r1(avg - next.weight)} kg`}</strong>
                </p>
              </>
            )}
            {waists.length >= 2 && (
              <p className="muted" style={{ marginTop: 8 }}>
                腰圍：{r1(waists[0].waist!)} → {r1(waists[waists.length - 1].waist!)} cm（{signed(waists[waists.length - 1].waist! - waists[0].waist!)} cm）
              </p>
            )}
            {steps.length > 0 && <details className="plan-disclosure">
              <summary>查看全部里程碑</summary>
              <p>{settings.planStartDate && `本階段從 ${settings.planStartDate} 的 ${r1(settings.planStartWeight!)} kg 起算。`}里程碑以本階段近 7 天的平均體重判斷。{showFatGoal && '目標體重依體脂率目標推算，實際體脂率以量測為準。'}</p>
              <ol className="milestones">
                {steps.map((m, i) => (
                  <li key={m.label} className={m.reached ? 'reached' : avg != null && i === nextIdx ? 'next' : ''}>
                    <span className="mark" aria-hidden="true">{m.reached ? '✓' : i + 1}</span>
                    <span className="grow">{m.label}</span>
                    <span className="muted">{m.reached ? '已達成' : avg != null && i === nextIdx ? '下個里程碑' : ''}</span>
                  </li>
                ))}
              </ol>
            </details>}
          </>
        ) : (
          <p className="muted">到「設定」頁規劃目標後，這裡會顯示每 1 公斤一階的里程碑。</p>
        )}
      </section>

      {logs.length > 1 && <section className="card body-trend" aria-label="變化趨勢">
        <h2>變化趨勢</h2>
        <Seg value={metric} onChange={setChoice} options={METRICS.map((k) => ({ value: k, label: METRIC[k].label }))} />
        <div className="chips" role="group" aria-label="期間" style={{ marginTop: 0 }}>
          {RANGES.map(([value, label]) => (
            <button key={value} type="button" className="chip" aria-pressed={range === value} onClick={() => setRange(value)}>{label}</button>
          ))}
        </div>
        {pts.length < 2 ? (
          <p className="trend-empty">
            {pts.length === 0
              ? `這段期間沒有${label}紀錄。`
              : `${label}只有 1 筆紀錄（${first}，${r1(pts[0][metric]!)} ${unit}），再量一次就能比較。`}
          </p>
        ) : (
          <>
            <p className="trend-sample"><strong>期間平均 {r1(pts.reduce((sum, l) => sum + l[metric]!, 0) / pts.length)} {unit}</strong><span>{pts.length} 筆量測</span></p>
            <LineChart xLabels={[first.slice(5), pts[pts.length - 1].date.slice(5)]} series={series} />
          </>
        )}
        {(showAverage || expected.length > 0) && (
          <div className="legend">
            <span><i style={{ background: series[0].color }} />實測體重</span>
            {showAverage && <span><i style={{ background: 'var(--accent)' }} />7 日平均</span>}
            {expected.length > 0 && <span><i style={{ background: 'var(--carbs)' }} />計畫預期</span>}
          </div>
        )}
        {change != null && (
          <p className="muted" style={{ marginTop: 8 }}>
            {label} {r1(pts[0][metric]!)} → {r1(pts[pts.length - 1][metric]!)} {unit}（{signed(change)} {metric === 'bodyFat' ? '個百分點' : unit}）
          </p>
        )}
        {showAverage && (
          <p className="note">
            單日體重會受水分、鹽分與生理週期影響，請看 7 日平均的走向。
            {expected.length > 0 && `虛線是計畫預期：從 ${settings.planStartDate!.slice(5)} 的 ${r1(settings.planStartWeight!)} kg 出發，照目前的熱量目標每週約 −${((deficit * 7) / KCAL_PER_KG).toFixed(2)} kg。7 日平均在虛線附近或下方就是照進度走。`}
          </p>
        )}
      </section>}

      <MeasurementHistory newestFirst={newestFirst} />
    </>
  )
}

const RECENT_COUNT = 5

function MeasurementHistory({ newestFirst }: { newestFirst: BodyLog[] }) {
  const [limit, setLimit] = useState(RECENT_COUNT)
  const shown = newestFirst.slice(0, limit)
  const more = Math.min(10, newestFirst.length - shown.length)

  return (
    <section className="card body-history" aria-label="歷史紀錄">
      <div className="row between">
        <h2>歷史紀錄</h2>
        {newestFirst.length > RECENT_COUNT && <span className="muted num" role="status">顯示 {shown.length} / {newestFirst.length} 筆</span>}
      </div>
      <ul className="list num" id="measurement-history">
        {shown.map(l => (
          <li key={l.date}>
            <time dateTime={l.date}>{l.date}</time>
            <div className="grow">
              {l.weight != null && <span>{r1(l.weight)} kg</span>}
              {l.bodyFat != null && <span>{r1(l.bodyFat)}%</span>}
              {l.waist != null && <span>腰 {r1(l.waist)} cm</span>}
            </div>
            <button className="icon-btn" aria-label={`刪除 ${l.date}`} onClick={() => db.bodyLogs.delete(l.date)}><Icon name="trash" size={20} /></button>
          </li>
        ))}
      </ul>
      {newestFirst.length > RECENT_COUNT && (
        <div className="row">
          {more > 0 && <button className="btn grow" aria-controls="measurement-history" onClick={() => setLimit(limit + more)}>再看 {more} 筆</button>}
          {shown.length > RECENT_COUNT && <button className="btn grow" aria-controls="measurement-history" onClick={() => setLimit(RECENT_COUNT)}>收合</button>}
        </div>
      )}
    </section>
  )
}

/** 體態重組看腰圍和肌力，不列體重里程碑。結論和首頁的每週回顧是同一份 */
function RecompProgress({ average, weightLabel }: { average?: number; weightLabel: string }) {
  const { settings, review } = useWeeklyReview()
  if (!review) return null
  const { waist, strength } = review
  const strengthText = strength.state === 'up' ? '進步' : strength.state === 'down' ? '下滑' : strength.state === 'flat' ? '持平' : '待累積'
  return (
    <>
      <p>
        <strong>體態重組</strong>
        {settings.planStartDate && <span className="muted"> · {settings.planStartDate} 起</span>}
      </p>
      <div className="body-steps">
        <Stat label="腰圍（近 28 天）" value={waist ? signed(waist.change) : '待量測'} unit={waist ? 'cm' : undefined} />
        <Stat label="肌力表現" value={strengthText} />
        <Stat label={weightLabel + '體重'} value={average == null ? '待量測' : r1(average)} unit={average == null ? undefined : 'kg'} />
      </div>
      <p className="review-verdict">
        <strong>{review.headline}</strong>
        <span>{review.detail}</span>
      </p>
      <p className="note">重組期間體重持平或微幅上升都正常，不設目標體重。每週量一次腰圍，固定在早上、同一個位置。</p>
    </>
  )
}

function measurementErrors({ date, weight, bodyFat, waist }: BodyLog, today: string) {
  return {
    date: (!date || date > today) && '日期請選今天或過去的日期。',
    weight: weight != null && !isPositiveFinite(weight) && '體重須大於 0 kg。',
    bodyFat: bodyFat != null && (!isPositiveFinite(bodyFat) || bodyFat >= 100) && '體脂率須大於 0% 且小於 100%。',
    waist: waist != null && !isPositiveFinite(waist) && '腰圍須大於 0 cm。',
  }
}

function EntryForm({ today, logs, focus }: { today: string; logs: BodyLog[]; focus?: boolean }) {
  const form = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focus) return
    const id = requestAnimationFrame(() => form.current?.scrollIntoView({ block: 'center', behavior: 'instant' }))
    return () => cancelAnimationFrame(id)
  }, [focus])
  const [feedback, setFeedback] = useState('')
  const [date, setDate] = useState(today)
  const [weight, setWeight] = useState('')
  const [bodyFat, setBodyFat] = useState('')
  const [waist, setWaist] = useState('')
  const existing = logs.find((l) => l.date === date)

  // 切換日期時帶入該日已有的數值，方便補填或修改
  useEffect(() => {
    setWeight(existing?.weight?.toString() ?? '')
    setBodyFat(existing?.bodyFat?.toString() ?? '')
    setWaist(existing?.waist?.toString() ?? '')
  }, [date, existing?.weight, existing?.bodyFat, existing?.waist])

  const num = (s: string) => s.trim() === '' ? undefined : Number(s)
  const entry: BodyLog = { date, weight: num(weight), bodyFat: num(bodyFat), waist: num(waist) }
  const empty = entry.weight == null && entry.bodyFat == null && entry.waist == null
  const errors = measurementErrors(entry, today)
  const error = Object.values(errors).filter(Boolean).join(' ')

  return (
    <div ref={form} onChange={() => setFeedback('')}>
      <label className="field" style={{ marginBottom: 10 }}>
        日期
        <input type="date" value={date} max={today} aria-invalid={!!errors.date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="grid3">
        <label className="field">
          體重 kg
          <input type="number" inputMode="decimal" step="0.1" min="0.1" aria-invalid={!!errors.weight} value={weight} onChange={(e) => setWeight(e.target.value)} />
        </label>
        <label className="field">
          體脂率 %
          <input type="number" inputMode="decimal" step="0.1" min="0.1" max="99.9" aria-invalid={!!errors.bodyFat} value={bodyFat} onChange={(e) => setBodyFat(e.target.value)} />
        </label>
        <label className="field">
          腰圍 cm
          <input type="number" inputMode="decimal" step="0.1" min="0.1" aria-invalid={!!errors.waist} value={waist} onChange={(e) => setWaist(e.target.value)} />
        </label>
      </div>
      {error && <p role="alert" className="planner-error">{error}</p>}
      <button className="btn primary block" style={{ marginTop: 12 }} disabled={empty || !!error} onClick={async () => {
        if (empty || Object.values(measurementErrors(entry, ymd(new Date()))).some(Boolean)) return
        try {
          await db.bodyLogs.put(entry)
          setFeedback('身體數據已儲存。')
        } catch {
          setFeedback('儲存失敗，請再試一次。')
        }
      }}>
        {existing ? '更新這天的紀錄' : '儲存'}
      </button>
      {feedback && <p className="feedback inline-feedback" role="status">{feedback}</p>}
    </div>
  )
}

/**
 * 自由試算：預設收合，從正式計畫的目標開始。有計畫時以目標體重為準，結果才會和設定頁的「目前計畫」一致；
 * 想看某個體脂率對應多少體重，再切到體脂率。
 */
function Simulator({ latest, settings }: { latest: BodyLog[]; settings: Settings }) {
  const hold = settings.phase === 'maintain' ? '維持體重' : settings.phase === 'recomp' ? '體態重組' : ''
  const planned = settings.planStartDate && !hold ? settings.targetWeight : undefined
  const lastW = latest.find((l) => l.weight != null)?.weight
  const lastBf = latest.find((l) => l.bodyFat != null)?.bodyFat
  const [weight, setWeight] = useState(lastW ?? 60)
  const [bf, setBf] = useState(lastBf ?? 30)
  const [target, setTarget] = useState(settings.targetBodyFat)
  const [mode, setMode] = useState<'weight' | 'bodyFat'>(planned ? 'weight' : 'bodyFat')
  const [targetKg, setTargetKg] = useState(planned ?? lastW ?? 60)
  const [tdee, setTdee] = useState(settings.tdee)
  const [intake, setIntake] = useState(settings.kcalGoal)
  const [lbmDelta, setLbmDelta] = useState(0)

  useEffect(() => { if (lastW != null) setWeight(lastW) }, [lastW])
  useEffect(() => { if (lastBf != null) setBf(lastBf) }, [lastBf])
  useEffect(() => setTarget(settings.targetBodyFat), [settings.targetBodyFat])
  useEffect(() => { setMode(planned ? 'weight' : 'bodyFat'); if (planned) setTargetKg(planned) }, [planned])
  useEffect(() => setTdee(settings.tdee), [settings.tdee])
  useEffect(() => setIntake(settings.kcalGoal), [settings.kcalGoal])

  const fat = (weight * bf) / 100
  const lbm = weight - fat
  const targetWeight = mode === 'weight' ? targetKg : (lbm + lbmDelta) / (1 - target / 100)
  const fatToLose = weight - targetWeight + lbmDelta
  const endBf = targetWeight > 0 ? ((fat - fatToLose) / targetWeight) * 100 : 0
  const valid = bf > 0 && bf < 100 && (mode === 'weight' ? targetKg > 0 && targetKg < weight && endBf > 0 : target > 0 && target < bf)
  const deficit = tdee - intake
  const weeks = deficit > 0 ? (fatToLose * KCAL_PER_KG) / (deficit * 7) : Infinity

  return (
    <details className="card">
      <summary>自由試算（不影響正式計畫）</summary>
      <p className="note">
        {hold
          ? `你目前的計畫是${hold}，沒有要減的量；這裡只是假設「如果要減」的試算。`
          : planned
            ? `從目前計畫的目標 ${r1(planned)} kg 開始，改這裡的數字不會動到計畫。`
            : '還沒有建立計畫，先用預設的目標體脂率試算。'}
        正式目標在設定頁編輯。
      </p>
      {(lastW == null || lastBf == null) && <p className="note">還沒有{lastW == null ? '體重' : ''}{lastW == null && lastBf == null ? '與' : ''}{lastBf == null ? '體脂' : ''}紀錄，先用範例數字代替，結果不代表你的狀況。</p>}
      <Seg value={mode} onChange={setMode} options={[{ value: 'weight', label: '目標體重' }, { value: 'bodyFat', label: '目標體脂率' }]} />
      <div className="grid3">
        <label className="field">目前體重 kg<NumInput value={weight} step={0.1} onChange={setWeight} /></label>
        <label className="field">目前體脂 %<NumInput value={bf} step={0.1} onChange={setBf} /></label>
        {mode === 'weight'
          ? <label className="field">目標體重 kg<NumInput key="kg" value={targetKg} step={0.1} onChange={setTargetKg} /></label>
          : <label className="field">目標體脂 %<NumInput key="bf" value={target} step={0.5} onChange={setTarget} /></label>}
      </div>
      <div className="grid3" style={{ marginTop: 10 }}>
        <label className="field">TDEE kcal<NumInput value={tdee} step={10} onChange={setTdee} /></label>
        <label className="field">每日攝取 kcal<NumInput value={intake} step={10} onChange={setIntake} /></label>
        <label className="field">
          去脂體重變化
          <select value={lbmDelta} onChange={(e) => setLbmDelta(Number(e.target.value))}>
            <option value={-0.5}>−0.5 kg</option>
            <option value={0}>維持</option>
            <option value={0.5}>+0.5 kg</option>
            <option value={1}>+1 kg</option>
          </select>
        </label>
      </div>
      <p className="muted" style={{ marginTop: 10 }}>
        目前脂肪約 {r1(fat)} kg · 去脂體重約 {r1(lbm)} kg
      </p>
      {valid ? (
        <div className="grid2 sim-results">
          {mode === 'weight'
            ? <Stat label="屆時體脂率" value={`約 ${r1(endBf)}`} unit="%" />
            : <Stat label="預估目標體重" value={`約 ${r1(targetWeight)}`} unit="kg" />}
          <Stat label="需減少脂肪" value={`約 ${r1(fatToLose)}`} unit="kg" />
          <Stat label="每日熱量赤字" value={r0(deficit)} unit="kcal" />
          <Stat label="理論所需時間" value={Number.isFinite(weeks) ? `約 ${r0(Math.ceil(weeks))}` : '—'} unit="週" />
        </div>
      ) : (
        <p className="muted">{mode === 'weight' ? '目標體重要低於目前體重，而且不能超過可減少的脂肪量。' : '目標體脂率需低於目前體脂率。'}</p>
      )}
      {valid && deficit <= 0 && <p className="muted" style={{ marginTop: 8 }}>目前攝取不低於 TDEE，沒有熱量赤字。</p>}
      <p className="note">
        簡化線性模型（每公斤脂肪約 7700 kcal），未納入代謝適應與水分波動，實際通常比估算慢。
        家用體脂計的體脂率誤差可達數個百分點，建議搭配腰圍與體重趨勢一起判斷。
      </p>
    </details>
  )
}


