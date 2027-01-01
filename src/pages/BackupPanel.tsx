import { useEffect, useRef, useState } from 'react'
import { BackupError, exportBackup, parseBackup, restoreBackup } from '../backup'
import { rememberExport, useBackupStatus } from '../backupStatus'
import { useLocalDay } from '../hooks'
import { ymd } from '../nutrition'

/** 獨立於個人資料與計畫。設定損壞時，錯誤畫面仍可載入這個還原入口。 */
export function BackupPanel({ onRestore, activityDates = [], focus = false }: {
  onRestore?: () => void; activityDates?: string[]; focus?: boolean
}) {
  const { day } = useLocalDay()
  const { label, due, count } = useBackupStatus(day, activityDates)
  const panel = useRef<HTMLElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!focus) return
    const id = requestAnimationFrame(() => {
      panel.current?.focus({ preventScroll: true })
      panel.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
    })
    return () => cancelAnimationFrame(id)
  }, [focus])

  async function exportData() {
    setBusy(true)
    setMsg('正在準備備份…')
    try {
      const backup = await exportBackup()
      const blob = new Blob([JSON.stringify(backup.file, null, 2)], { type: 'application/json' })
      const filename = `fitness-backup-${ymd(new Date())}.json`
      const file = new File([blob], filename, { type: 'application/json' })
      const share = window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })
      if (share) {
        await navigator.share({ files: [file], title: '健身日誌備份' })
      } else {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = filename
        try { a.click() } finally { URL.revokeObjectURL(a.href) }
      }
      const note = backup.warning || (rememberExport(backup.file.exportedAt) ? '' : '瀏覽器無法儲存匯出時間。')
      setMsg((share ? '已交給分享工具，請確認檔案已存好。' : '已匯出備份檔。') + note)
    } catch (error) {
      setMsg(error instanceof DOMException && error.name === 'AbortError' ? '已取消匯出。' : '備份未完成，請確認瀏覽器儲存權限並重試。')
    } finally {
      setBusy(false)
    }
  }

  async function importData(file: File) {
    setBusy(true)
    setMsg('正在檢查備份…')
    try {
      const backup = parseBackup(await file.text())
      const { mealLogs, bodyLogs, sessions, cardioLogs } = backup.data
      const counts = `飲食 ${mealLogs.length} 筆、體態 ${bodyLogs.length} 筆、訓練 ${sessions.length + cardioLogs.length} 筆。`
      if (!confirm(`${counts}\n匯入會覆蓋目前所有資料，確定繼續？`)) {
        setMsg('已取消匯入，原資料未變更。')
        return
      }
      setMsg('正在還原資料…')
      await restoreBackup(backup)
      setMsg('匯入完成。')
      onRestore?.()
    } catch (error) {
      const reason = error instanceof BackupError ? error.message : '無法讀取或寫入，請檢查檔案與可用空間。'
      setMsg('匯入失敗。' + reason + '原資料已保留。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card backup-panel" aria-label="資料備份" ref={panel} tabIndex={-1}>
      <h2>資料備份</h2>
      <div className={due ? 'backup-stamp due' : 'backup-stamp'}>
        <strong>{label}</strong>
        {due && <span>已累積 {count} 天紀錄，建議匯出備份。</span>}
      </div>
      <p className="muted">資料只存於這個瀏覽器。匯入會覆蓋現有資料，請先匯出並確認檔案已保存。</p>
      <div className="row">
        <button className="btn grow" style={{ minHeight: 44 }} disabled={busy} onClick={exportData}>匯出 JSON</button>
        <button className="btn grow" style={{ minHeight: 44 }} disabled={busy} onClick={() => fileRef.current?.click()}>從備份匯入</button>
      </div>
      <input
        ref={fileRef} type="file" accept="application/json,.json" hidden disabled={busy}
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void importData(file)
        }}
      />
      {msg && <p className="note" role="status">{msg}</p>}
    </section>
  )
}
