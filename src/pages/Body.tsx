import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Icon, LineChart, NumInput, PageTitle, Stat } from '../components'
import { db, type BodyLog } from '../db'
import { useSettings } from '../hooks'
import { calibrateTdee, daysBetween, KCAL_PER_KG, movingAverage, r0, r1, ymd } from '../nutrition'
import { milestones } from '../plan'

export default function Body() {
  const today = ymd(new Date())
  const logs = useLiveQuery(() => db.bodyLogs.orderBy('date').toArray(), []) ?? []
  const mealLogs = useLiveQuery(() => db.mealLogs.toArray(), []) ?? []
  const settings = useSettings()

  const weights = logs.filter((l) => l.weight != null)
  const ma = movingAverage(logs)
  const first = weights[0]?.date ?? today
  const cal = calibrateTdee(logs, mealLogs, today)

  // 里程碑：以 7 日平均體重對照計畫的起始與目標體重
  const avg = ma.length ? ma[ma.length - 1].value : undefined
  const steps = settings.planStartWeight && settings.targetWeight ? milestones(settings.planStartWeight, settings.targetWeight, avg) : []
  const nextIdx = steps.findIndex((m) => !m.reached)
  const waists = logs.filter((l) => l.waist != null && (!settings.planStartDate || l.date >= settings.planStartDate))
  const tdeeGap = cal.ok ? Math.round(cal.tdee!) - settings.tdee : 0

  return (
    <>
      <PageTitle icon="body" title="體態與目標" />
      <section className="card"><h2>最近一次測量</h2>{logs.length ? <><p>{logs[logs.length - 1].date}</p><div className="grid3">{([['體重','weight','kg'],['體脂率','bodyFat','%'],['腰圍','waist','cm']] as const).map(([label,key,unit]) => <Stat key={key} label={label} value={String(logs[logs.length - 1][key] ?? '—')} unit={unit} />)}</div></> : <p>記下第一筆測量值，開始觀察變化。</p>}</section>
      <section className="card">
        <h2>目標進度</h2>
        {steps.length ? (
          <>
            <p className="muted">
              {settings.planStartDate} 起：{r1(settings.planStartWeight!)} → {r1(settings.targetWeight!)} kg
              {avg != null && ` · 目前 7 日平均 ${r1(avg)} kg`}
            </p>
            <ol className="milestones">
              {steps.map((m, i) => (
                <li key={m.label} className={m.reached ? 'reached' : i === nextIdx ? 'next' : ''}>
                  <span className="mark" aria-hidden="true">{m.reached ? '✓' : i + 1}</span>
                  <span className="grow">{m.label}</span>
                  <span className="muted">
                    {m.reached ? '已達成' : i === nextIdx && avg != null ? `還差 ${r1(avg - m.weight)} kg` : ''}
                  </span>
                </li>
              ))}
            </ol>
            {waists.length >= 2 && (
              <p className="muted" style={{ marginTop: 8 }}>
                腰圍：{r1(waists[0].waist!)} → {r1(waists[waists.length - 1].waist!)} cm（{(waists[waists.length - 1].waist! - waists[0].waist!) > 0 ? '+' : ''}{r1(waists[waists.length - 1].waist! - waists[0].waist!)} cm）
              </p>
            )}
            <p className="note">里程碑以 7 日平均體重判斷，不看單日數字。體重沒動但腰圍變小，同樣是進步。</p>
          </>
        ) : (
          <p className="muted">到「設定」頁規劃目標後，這裡會顯示每 1 公斤一階的里程碑。</p>
        )}
      </section>
      <details className="card"><summary>記錄或更新身體數據</summary><EntryForm today={today} logs={logs} /></details>

      <section className="card">
        <h2>體重趨勢</h2>
        <LineChart
          xLabels={[first.slice(5),weights[weights.length - 1]?.date.slice(5) ?? '']}
          series={[
            { color: 'var(--muted)', dots: true, points: weights.map((l) => ({ x: daysBetween(first, l.date), y: l.weight! })) },
            { color: 'var(--accent)', points: ma.map((p) => ({ x: daysBetween(first, p.date), y: p.value })) },
          ]}
        />
        <div className="legend">
          <span><i style={{ background: 'var(--muted)' }} />每日體重</span>
          <span><i style={{ background: 'var(--accent)' }} />7 日平均</span>
        </div>
        <p className="note">單日體重會受水分、鹽分與生理週期影響，請看 7 日平均的走向。</p>
      </section>

      <Simulator latest={[...logs].reverse()} tdee={settings.tdee} intake={settings.kcalGoal} targetBf={settings.targetBodyFat} />

      <section className="card">
        <h2>每日能量消耗估算（近 28 天）</h2><p>目前設定 {settings.tdee} kcal／天</p>
        <p className="muted">
          近 {cal.windowDays} 天內，體重已記 {cal.weighDays} 天，飲食已記 {cal.loggedDays} 天。校正需要至少 6 天體重紀錄，首末相隔至少 14 天，且至少 14 天有飲食紀錄。
        </p>
        {cal.ok ? (
          <>
            <div className="grid3">
              <Stat label="平均攝取" value={r0(cal.avgIntake!)} unit="kcal" />
              <Stat label="體重趨勢" value={`${cal.kgPerWeek! > 0 ? '+' : ''}${cal.kgPerWeek!.toFixed(2)}`} unit="kg/週" />
              <Stat label="反推 TDEE" value={r0(cal.tdee!)} unit="kcal" />
            </div>
            <div className="row between" style={{ marginTop: 10 }}>
              <span className="muted">目前設定：{settings.tdee} kcal</span>
              <button className="btn small" onClick={() => { if (window.confirm(`將每日消耗設定從 ${settings.tdee} 更新為 ${Math.round(cal.tdee!)} kcal？`)) void db.settings.update('main', { tdee: Math.round(cal.tdee!), tdeeSource: 'calibrated' }) }}>
                套用到設定
              </button>
            </div>
            {Math.abs(tdeeGap) > 100 && (
              <p className="tdee-alert" role="status">
                依紀錄反推的每日消耗比計畫用的{tdeeGap > 0 ? '高' : '低'} {Math.abs(tdeeGap)} kcal。{tdeeGap < 0 ? '照目前的熱量目標，實際赤字比預期小，進度會比估算慢。' : '照目前的熱量目標，實際赤字比預期大。'}建議先套用到設定，再到「設定」頁重新規劃目標；系統不會自動更改你的熱量目標。
              </p>
            )}
            <p className="note">
              只計入有記錄的日子；若有漏記的餐點，反推出的 TDEE 會偏低。飲食紀錄越完整，這個數字越可信。
            </p>
          </>
        ) : (
          <p className="muted">資料還不夠：{cal.reason}</p>
        )}
      </section>

      <section className="card">
        <h2>歷史紀錄</h2>
        <ul className="list">
          {[...logs].reverse().slice(0, 30).map((l) => (
            <li key={l.date}>
              <span className="grow">{l.date}</span>
              <span className="num">
                {l.weight != null && `${r1(l.weight)} kg`}
                {l.bodyFat != null && ` · ${r1(l.bodyFat)}%`}
                {l.waist != null && ` · 腰 ${r1(l.waist)} cm`}
              </span>
              <button className="icon-btn" aria-label={`刪除 ${l.date}`} onClick={() => db.bodyLogs.delete(l.date)}><Icon name="trash" size={20} /></button>
            </li>
          ))}
          {!logs.length && <li className="muted">尚無紀錄。</li>}
        </ul>
      </section>
    </>
  )
}

function EntryForm({ today, logs }: { today: string; logs: BodyLog[] }) {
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

  const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? undefined : Number(s))
  const entry: BodyLog = { date, weight: num(weight), bodyFat: num(bodyFat), waist: num(waist) }
  const empty = entry.weight == null && entry.bodyFat == null && entry.waist == null

  return (
    <section className="card">
      <h2>記錄身體數據</h2>
      <label className="field" style={{ marginBottom: 10 }}>
        日期
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="grid3">
        <label className="field">
          體重 kg
          <input type="number" inputMode="decimal" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} />
        </label>
        <label className="field">
          體脂率 %
          <input type="number" inputMode="decimal" step="0.1" value={bodyFat} onChange={(e) => setBodyFat(e.target.value)} />
        </label>
        <label className="field">
          腰圍 cm
          <input type="number" inputMode="decimal" step="0.1" value={waist} onChange={(e) => setWaist(e.target.value)} />
        </label>
      </div>
      <button className="btn primary block" style={{ marginTop: 12 }} disabled={empty || !date} onClick={async () => {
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
    </section>
  )
}

function Simulator(props: { latest: BodyLog[]; tdee: number; intake: number; targetBf: number }) {
  const lastW = props.latest.find((l) => l.weight != null)?.weight
  const lastBf = props.latest.find((l) => l.bodyFat != null)?.bodyFat
  const [weight, setWeight] = useState(lastW ?? 60)
  const [bf, setBf] = useState(lastBf ?? 30)
  const [target, setTarget] = useState(props.targetBf)
  const [tdee, setTdee] = useState(props.tdee)
  const [intake, setIntake] = useState(props.intake)
  const [lbmDelta, setLbmDelta] = useState(0)

  useEffect(() => { if (lastW != null) setWeight(lastW) }, [lastW])
  useEffect(() => { if (lastBf != null) setBf(lastBf) }, [lastBf])
  useEffect(() => setTarget(props.targetBf), [props.targetBf])
  useEffect(() => setTdee(props.tdee), [props.tdee])
  useEffect(() => setIntake(props.intake), [props.intake])

  const fat = (weight * bf) / 100
  const lbm = weight - fat
  const valid = target > 0 && target < bf && bf < 100
  const targetWeight = (lbm + lbmDelta) / (1 - target / 100)
  const fatToLose = fat - (targetWeight * target) / 100
  const deficit = tdee - intake
  const weeks = deficit > 0 ? (fatToLose * KCAL_PER_KG) / (deficit * 7) : Infinity

  return (
    <section className="card">
      <h2>減脂情境模擬</h2><p className="note">此處調整僅用於試算。正式目標在設定頁編輯。</p><p>{lastW == null || lastBf == null ? '缺少的測量值以示例參數試算。' : '起始參數採用最近的體重與體脂紀錄。'}</p><details><summary>調整模擬參數</summary>
      <div className="grid3">
        <label className="field">目前體重 kg<NumInput value={weight} step={0.1} onChange={setWeight} /></label>
        <label className="field">目前體脂 %<NumInput value={bf} step={0.1} onChange={setBf} /></label>
        <label className="field">目標體脂 %<NumInput value={target} step={0.5} onChange={setTarget} /></label>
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
        目前脂肪 {r1(fat)} kg · 去脂體重 {r1(lbm)} kg
      </p>
      </details>
      {valid ? (
        <div className="grid2 sim-results">
          <Stat label="理論目標體重" value={targetWeight.toFixed(2)} unit="kg" />
          <Stat label="需減少脂肪" value={fatToLose.toFixed(2)} unit="kg" />
          <Stat label="每日熱量赤字" value={r0(deficit)} unit="kcal" />
          <Stat label="理論所需時間" value={Number.isFinite(weeks) ? r0(Math.ceil(weeks)) : '—'} unit="週" />
        </div>
      ) : (
        <p className="muted">目標體脂率需低於目前體脂率。</p>
      )}
      {valid && deficit <= 0 && <p className="muted" style={{ marginTop: 8 }}>目前攝取不低於 TDEE，沒有熱量赤字。</p>}
      <p className="note">
        簡化線性模型（每公斤脂肪約 7700 kcal），未納入代謝適應與水分波動，實際通常比估算慢。
        家用體脂計的體脂率誤差可達數個百分點，建議搭配腰圍與體重趨勢一起判斷。
      </p>
    </section>
  )
}


