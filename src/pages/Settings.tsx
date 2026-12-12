import { useRef, useState } from 'react'
import { NumInput, PageTitle } from '../components'
import { db, TABLES } from '../db'
import GoalPlanner from './GoalPlanner'
import { useSettings } from '../hooks'
import { ymd } from '../nutrition'

type NumericKey = 'kcalGoal' | 'proteinGoal' | 'carbGoal' | 'fatGoal' | 'tdee' | 'targetBodyFat' | 'weeklyWorkoutGoal'

// 進階設定：直接改數值。一般情況請用「規劃目標」，由個人資料與目標推算
const FIELDS: { key: NumericKey; label: string; step?: number }[] = [
  { key: 'kcalGoal', label: '每日熱量目標 kcal', step: 10 },
  { key: 'proteinGoal', label: '蛋白質目標 g' },
  { key: 'carbGoal', label: '碳水目標 g' },
  { key: 'fatGoal', label: '脂肪目標 g' },
  { key: 'tdee', label: '估計 TDEE kcal', step: 10 },
  { key: 'targetBodyFat', label: '目標體脂率 %', step: 0.5 },
  { key: 'weeklyWorkoutGoal', label: '每週重訓目標 次' },
]

export default function SettingsPage() {
  const settings = useSettings()
  const fileRef = useRef<HTMLInputElement>(null)
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  const [msg, setMsg] = useState('')

  const macroKcal = settings.proteinGoal * 4 + settings.carbGoal * 4 + settings.fatGoal * 9

  async function exportData() {
    const data: Record<string, unknown[]> = {}
    for (const t of TABLES) data[t] = await db.table(t).toArray()
    const blob = new Blob([JSON.stringify({ app: 'fitness-coach', version: 1, exportedAt: new Date().toISOString(), data }, null, 2)], {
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

      <details className="card">
        <summary>進階設定：手動調整數值</summary>
        <p className="note">手動修改不會留下目標歷史，也不套用安全下限。</p>{[['飲食與營養', FIELDS.slice(0,4)], ['體態與消耗', FIELDS.slice(4,6)], ['每週肌力訓練（含教練課）', FIELDS.slice(6)]] .map(([title,fields]) => <div key={String(title)}><h3>{String(title)}</h3>
        <div className="grid2">
          {(fields as typeof FIELDS).map((f) => (
            <label className="field" key={f.key}>
              {f.label}
              <NumInput
                value={settings[f.key]}
                step={f.step}
                onChange={(n) => db.settings.put({ ...settings, [f.key]: n, ...(f.key === 'tdee' ? { tdeeSource: 'manual' as const } : {}) })}
              />
            </label>
          ))}
        </div>
        </div>)}
        <p className="note">
          三大營養素目標合計約 {macroKcal} kcal
          {Math.abs(macroKcal - settings.kcalGoal) > 50 && '，與熱量目標差距超過 50 kcal，建議調整其中一項'}。
        </p>
      </details>

      <section className="card">
        <h2>安裝到手機</h2>
        {standalone ? (
          <p className="muted">目前就是以安裝後的 App 形式開啟，可以離線使用。</p>
        ) : (
          <>
            <p className="muted">用手機瀏覽器打開這個網址後，加入主畫面就能像 App 一樣全螢幕開啟、離線使用。</p>
            <ul className="install-steps">
              <li><strong>iPhone（Safari）</strong>：點下方的分享按鈕 → 加入主畫面。</li>
              <li><strong>Android（Chrome）</strong>：點右上角選單 → 安裝應用程式（或加到主畫面）。</li>
            </ul>
          </>
        )}
        <p className="note">手機和電腦的資料各自獨立，不會自動同步。要搬資料時，在一邊匯出備份，再到另一邊匯入。</p>
      </section>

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
    </>
  )
}
