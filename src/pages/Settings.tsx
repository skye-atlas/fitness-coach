import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { PageTitle } from '../components'
import { db, type Settings } from '../db'
import { BackupPanel } from './BackupPanel'
import GoalPlanner from './GoalPlanner'
import { addGoalRecord } from '../goals'
import { useSettings } from '../hooks'
import { useActivityDates } from '../backupStatus'
import { ymd } from '../nutrition'
import { ACTIVITY, bmr, macroKcal, manualWarnings } from '../plan'
import { duplicateDays, mergeSameDaySessions } from '../workout'

type NumericKey = 'kcalGoal' | 'proteinGoal' | 'carbGoal' | 'fatGoal' | 'tdee' | 'targetBodyFat' | 'weeklyWorkoutGoal'

// 進階設定：直接改數值。一般情況請用「規劃目標」，由個人資料與目標推算
const GROUPS: [title: string, fields: { key: NumericKey; label: string; step?: number }[]][] = [
  ['飲食與營養', [
    { key: 'kcalGoal', label: '每日熱量目標 kcal', step: 10 },
    { key: 'proteinGoal', label: '蛋白質目標 g' },
    { key: 'carbGoal', label: '碳水目標 g' },
    { key: 'fatGoal', label: '脂肪目標 g' },
  ]],
  ['體態與消耗', [
    { key: 'tdee', label: '每日消耗（TDEE）kcal', step: 10 },
    { key: 'targetBodyFat', label: '目標體脂率 %', step: 0.5 },
  ]],
  ['每週肌力訓練', [{ key: 'weeklyWorkoutGoal', label: '每週重訓目標 天' }]],
]
const KEYS = GROUPS.flatMap(([, fields]) => fields.map((x) => x.key))
const NUTRITION: NumericKey[] = ['kcalGoal', 'proteinGoal', 'carbGoal', 'fatGoal', 'tdee']

function invalidGoal(key: NumericKey, value: number) {
  if (!Number.isFinite(value)) return '請填寫有效數值。'
  if (key === 'weeklyWorkoutGoal') return Number.isInteger(value) && value >= 0 && value <= 7 ? '' : '請填 0 到 7 的整數。'
  if (key === 'targetBodyFat') return value > 0 && value < 100 ? '' : '體脂率須大於 0 且小於 100%。'
  if (key === 'kcalGoal' || key === 'tdee') return value > 0 ? '' : '熱量須大於 0。'
  return value >= 0 ? '' : '營養素不能是負數。'
}

/**
 * 手動調整目標數值。先改草稿、按儲存才生效：
 * 儲存前會用和「規劃目標」相同的限制檢查一次，超出時列出原因並要求確認；
 * 熱量、營養素、每日消耗或每週重訓天數有變動時，同樣留一筆目標歷史。
 */
function ManualGoals({ settings }: { settings: Settings }) {
  const today = ymd(new Date())
  const weight = useLiveQuery(async () => (await db.bodyLogs.orderBy('date').reverse().toArray()).find((l) => l.weight != null)?.weight, [])
  const pick = (v: Settings) => Object.fromEntries(KEYS.map(k => [k, String(v[k])])) as Record<NumericKey, string>
  const [inputs, setInputs] = useState(() => pick(settings))
  const draft = Object.fromEntries(KEYS.map(k => [k, inputs[k] === '' ? NaN : Number(inputs[k])])) as Record<NumericKey, number>
  const invalid = KEYS.some(k => invalidGoal(k, draft[k]))
  const [msg, setMsg] = useState('')
  const saved = KEYS.map((k) => settings[k]).join('|')
  // 其他地方改了設定（例如套用新計畫）時，草稿跟著更新
  useEffect(() => setInputs(pick(settings)), [saved]) // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = KEYS.some((k) => draft[k] !== settings[k])
  const age = settings.birthYear ? new Date().getFullYear() - settings.birthYear : undefined
  const base = settings.sex && age && settings.heightCm && weight != null ? bmr(settings.sex, age, settings.heightCm, weight) : undefined
  const total = macroKcal(draft.proteinGoal, draft.carbGoal, draft.fatGoal)
  const gap = total - draft.kcalGoal
  const warnings = invalid ? [] : manualWarnings(
    { kcal: draft.kcalGoal, protein: draft.proteinGoal, carbs: draft.carbGoal, fat: draft.fatGoal, tdee: draft.tdee },
    base, weight,
  )

  async function save() {
    if (KEYS.some(k => invalidGoal(k, draft[k]))) return
    if (warnings.length && !window.confirm(`這組數值超出規劃目標時會套用的限制：\n\n${warnings.map((w) => '・' + w).join('\n')}\n\n確定要照這組數值儲存嗎？`)) return
    const nutritionChanged = NUTRITION.some((k) => draft[k] !== settings[k])
    const workoutChanged = draft.weeklyWorkoutGoal !== settings.weeklyWorkoutGoal
    await db.transaction('rw', db.settings, db.goalHistory, async () => {
      if (nutritionChanged || workoutChanged) {
        await addGoalRecord({
          date: today, kcalGoal: draft.kcalGoal, proteinGoal: draft.proteinGoal, carbGoal: draft.carbGoal, fatGoal: draft.fatGoal,
          tdee: draft.tdee, startWeight: weight ?? settings.planStartWeight ?? 0, targetWeight: settings.targetWeight ?? 0,
          targetBodyFat: draft.targetBodyFat, source: nutritionChanged ? 'manual' : 'workout', kind: 'adjust', weeklyWorkoutGoal: draft.weeklyWorkoutGoal,
        }, settings)
      }
      await db.settings.put({ ...settings, ...draft, ...(draft.tdee !== settings.tdee ? { tdeeSource: 'manual' as const } : {}) })
    })
    setMsg(nutritionChanged || workoutChanged ? '已儲存，並記入目標歷史。' : '已儲存。')
  }

  return (
    <details className="card">
      <summary style={{ minHeight: 44 }}>進階設定：手動調整數值</summary>
      <p className="note">
        一般情況請用上方的「規劃目標」。這裡適合照營養師給的數字填，或只想微調其中一項。改完按儲存才會生效。
      </p>
      {GROUPS.map(([title, fields]) => (
        <div key={title}>
          <h3>{title}</h3>
          <div className="grid2">
            {fields.map(({ key, label, step }) => {
              const error = invalidGoal(key, draft[key])
              return (
                <div key={key}>
                  <label className="field">
                    {label}
                    <input
                      type="number" inputMode={key === 'weeklyWorkoutGoal' ? 'numeric' : 'decimal'}
                      min={0} max={key === 'weeklyWorkoutGoal' ? 7 : key === 'targetBodyFat' ? 100 : undefined}
                      step={step} value={inputs[key]} aria-invalid={!!error} aria-describedby={error ? key + '-error' : undefined}
                      onChange={e => { setInputs({ ...inputs, [key]: e.target.value }); setMsg('') }}
                    />
                  </label>
                  {error && <p role="alert" className="note" id={key + '-error'} style={{ color: 'var(--danger)' }}>{error}</p>}
                </div>
              )
            })}
          </div>
          {title === '飲食與營養' && Number.isFinite(gap) && (
            <>
              <p className="note">
                三大營養素合計 {total} kcal（蛋白質與碳水每克 4 kcal、脂肪每克 9 kcal）
                {gap === 0 ? '，和每日熱量一致。' : `，比每日熱量${gap > 0 ? '多' : '少'} ${Math.abs(gap)} kcal。`}
              </p>
              {Math.abs(gap) > 20 && (
                <button
                  type="button" className="btn small"
                  onClick={() => setInputs({ ...inputs, carbGoal: String(Math.max(0, Math.round((draft.kcalGoal - draft.proteinGoal * 4 - draft.fatGoal * 9) / 4))) })}
                >
                  用碳水補齊差距
                </button>
              )}
            </>
          )}
        </div>
      ))}
      {warnings.length > 0 && (
        <ul className="manual-warn" role="status">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      )}
      {base == null && <p className="note">填完個人資料並記錄體重後，才能檢查熱量是否低於基礎代謝。</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn grow" disabled={!dirty} onClick={() => { setInputs(pick(settings)); setMsg('') }}>還原</button>
        <button className="btn primary grow" disabled={!dirty || invalid} onClick={save}>儲存</button>
      </div>
      {msg && <p className="note" role="status">{msg}</p>}
    </details>
  )
}

export default function SettingsPage({ intent }: { intent?: string }) {
  const settings = useSettings()
  const activityDates = useActivityDates()
  const [revision, setRevision] = useState(0)
  const dupDays = useLiveQuery(async () => duplicateDays(await db.sessions.toArray()), []) ?? 0
  const [mergeMsg, setMergeMsg] = useState('')

  async function mergeSessions() {
    if (!confirm(`有 ${dupDays} 天存了多筆訓練紀錄。合併後每天只留一筆，動作、組數和備註都會保留，但無法還原成原本的多筆。確定合併？`)) return
    const r = await mergeSameDaySessions()
    setMergeMsg(`已合併 ${r.days} 天的紀錄，少了 ${r.removed} 筆重複的訓練。`)
  }

  const validActivity = settings.activity == null || Object.hasOwn(ACTIVITY, settings.activity)
  return (
    <>
      <PageTitle icon="settings" title="設定" />
      {validActivity
        ? <GoalPlanner key={revision} settings={settings} />
        : <p className="feedback" role="alert">日常活動量無法辨識，請從下方匯入有效備份。</p>}
      <ManualGoals key={'manual-' + revision} settings={settings} />
      <BackupPanel activityDates={activityDates} focus={intent === 'backup'}
        onRestore={() => { setRevision(v => v + 1); setMergeMsg('') }} />

      {(dupDays > 0 || mergeMsg) && (
        <section className="card">
          <h2>整理訓練紀錄</h2>
          {dupDays > 0 && (
            <>
              <p className="muted">有 {dupDays} 天存了多筆訓練紀錄。合併後每天只留一筆，動作、組數和備註都會保留。</p>
              <button className="btn block" onClick={mergeSessions}>合併同一天的訓練紀錄</button>
            </>
          )}
          {mergeMsg && <p className="plan-applied" role="status">✓ {mergeMsg}</p>}
        </section>
      )}
    </>
  )
}
