import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { NumInput, PageTitle } from '../components'
import { clearLegacyBlank, db, TABLES, type Settings } from '../db'
import GoalPlanner from './GoalPlanner'
import { addGoalRecord } from '../goals'
import { useSettings } from '../hooks'
import { ymd } from '../nutrition'
import { bmr, macroKcal, manualWarnings } from '../plan'
import { duplicateDays, mergeSameDaySessions } from '../workout'

/** 備份格式版本。2 起，飲食紀錄沒填的營養素不再存成 0 */
const BACKUP_VERSION = 2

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

/**
 * 手動調整目標數值。先改草稿、按儲存才生效：
 * 儲存前會用和「規劃目標」相同的限制檢查一次，超出時列出原因並要求確認；
 * 熱量、營養素、每日消耗或每週重訓天數有變動時，同樣留一筆目標歷史。
 */
function ManualGoals({ settings }: { settings: Settings }) {
  const today = ymd(new Date())
  const weight = useLiveQuery(async () => (await db.bodyLogs.orderBy('date').reverse().toArray()).find((l) => l.weight != null)?.weight, [])
  const pick = (v: Settings) => Object.fromEntries(KEYS.map((k) => [k, v[k]])) as Record<NumericKey, number>
  const [draft, setDraft] = useState(() => pick(settings))
  const [msg, setMsg] = useState('')
  const saved = KEYS.map((k) => settings[k]).join('|')
  // 其他地方改了設定（例如套用新計畫）時，草稿跟著更新
  useEffect(() => setDraft(pick(settings)), [saved]) // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = KEYS.some((k) => draft[k] !== settings[k])
  const age = settings.birthYear ? new Date().getFullYear() - settings.birthYear : undefined
  const base = settings.sex && age && settings.heightCm && weight != null ? bmr(settings.sex, age, settings.heightCm, weight) : undefined
  const total = macroKcal(draft.proteinGoal, draft.carbGoal, draft.fatGoal)
  const gap = total - draft.kcalGoal
  const warnings = manualWarnings(
    { kcal: draft.kcalGoal, protein: draft.proteinGoal, carbs: draft.carbGoal, fat: draft.fatGoal, tdee: draft.tdee },
    base, weight,
  )

  async function save() {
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
      <summary>進階設定：手動調整數值</summary>
      <p className="note">
        一般情況請用上方的「規劃目標」。這裡適合照營養師給的數字填，或只想微調其中一項。改完按儲存才會生效。
      </p>
      {GROUPS.map(([title, fields]) => (
        <div key={title}>
          <h3>{title}</h3>
          <div className="grid2">
            {fields.map((x) => (
              <label className="field" key={x.key}>
                {x.label}
                <NumInput value={draft[x.key]} step={x.step} onChange={(n) => { setDraft((d) => ({ ...d, [x.key]: n })); setMsg('') }} />
              </label>
            ))}
          </div>
          {title === '飲食與營養' && (
            <>
              <p className="note">
                三大營養素合計 {total} kcal（蛋白質與碳水每克 4 kcal、脂肪每克 9 kcal）
                {gap === 0 ? '，和每日熱量一致。' : `，比每日熱量${gap > 0 ? '多' : '少'} ${Math.abs(gap)} kcal。`}
              </p>
              {Math.abs(gap) > 20 && (
                <button
                  type="button" className="btn small"
                  onClick={() => setDraft((d) => ({ ...d, carbGoal: Math.max(0, Math.round((d.kcalGoal - d.proteinGoal * 4 - d.fatGoal * 9) / 4)) }))}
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
      {base == null && <p className="note">填完上方的個人資料並記錄體重後，才能檢查熱量是否低於基礎代謝。</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn grow" disabled={!dirty} onClick={() => { setDraft(pick(settings)); setMsg('') }}>還原</button>
        <button className="btn primary grow" disabled={!dirty} onClick={save}>儲存</button>
      </div>
      {msg && <p className="note" role="status">{msg}</p>}
    </details>
  )
}

export default function SettingsPage() {
  const settings = useSettings()
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const dupDays = useLiveQuery(async () => duplicateDays(await db.sessions.toArray()), []) ?? 0
  const [mergeMsg, setMergeMsg] = useState('')

  async function mergeSessions() {
    if (!confirm(`有 ${dupDays} 天存了多筆訓練紀錄。合併後每天只留一筆，動作、組數和備註都會保留，但無法還原成原本的多筆。確定合併？`)) return
    const r = await mergeSameDaySessions()
    setMergeMsg(`已合併 ${r.days} 天的紀錄，少了 ${r.removed} 筆重複的訓練。`)
  }

  async function exportData() {
    const data: Record<string, unknown[]> = {}
    for (const t of TABLES) data[t] = await db.table(t).toArray()
    const blob = new Blob([JSON.stringify({ app: 'fitness-coach', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data }, null, 2)], {
      type: 'application/json',
    })
    const filename = `fitness-backup-${ymd(new Date())}.json`
    // 手機上改用系統的分享面板，可以直接存到雲端硬碟、檔案 App 或傳給自己
    const file = new File([blob], filename, { type: 'application/json' })
    if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: '健身日誌備份' })
        setMsg('已開啟分享面板，請選擇要存放備份的位置。')
      } catch {
        setMsg('已取消匯出。')
      }
      return
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    a.click()
    URL.revokeObjectURL(a.href)
    setMsg('已匯出備份檔。')
  }

  async function importData(file: File) {
    try {
      const parsed = JSON.parse(await file.text())
      if (parsed?.app !== 'fitness-coach' || !parsed.data) throw new Error('不是這個 App 的備份檔')
      if (!(parsed.version >= 2) && Array.isArray(parsed.data.mealLogs)) parsed.data.mealLogs.forEach(clearLegacyBlank)
      if (!confirm('匯入會覆蓋目前所有資料，確定繼續？')) return
      await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
        for (const t of TABLES) {
          await db.table(t).clear()
          if (Array.isArray(parsed.data[t])) await db.table(t).bulkPut(parsed.data[t])
        }
      })
      setMsg('匯入完成。')
    } catch (e) {
      setMsg(`匯入失敗：${e instanceof Error ? e.message : '檔案格式錯誤'}`)
    }
  }

  return (
    <>
      <PageTitle icon="settings" title="設定" />
      <GoalPlanner settings={settings} />

      <ManualGoals settings={settings} />

      <section className="card">
        <h2>資料備份</h2>
        <p className="muted">
          所有資料只存在這台裝置的瀏覽器裡。清除瀏覽器資料會一併刪除，請定期匯出備份。
        </p>
        <div className="row">
          <button className="btn grow" onClick={exportData}>匯出 JSON</button>
          <button className="btn grow" onClick={() => fileRef.current?.click()}>從備份匯入</button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) importData(f)
            e.target.value = ''
          }}
        />
        {msg && <p className="note" role="status">{msg}</p>}
      </section>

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
