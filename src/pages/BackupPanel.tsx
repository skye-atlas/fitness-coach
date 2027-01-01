import { useRef, useState } from 'react'
import { BackupError, exportBackup, parseBackup, restoreBackup } from '../backup'
import { ymd } from '../nutrition'

/** 獨立於個人資料與計畫。設定損壞時，錯誤畫面仍可載入這個還原入口。 */
export function BackupPanel({ onRestore }: { onRestore?: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  async function exportData() {
    setBusy(true)
    setMsg('正在準備備份…')
    try {
      const backup = await exportBackup()
      const blob = new Blob([JSON.stringify(backup.file, null, 2)], { type: 'application/json' })
      const filename = `fitness-backup-${ymd(new Date())}.json`
      const file = new File([blob], filename, { type: 'application/json' })
      if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: '健身日誌備份' })
        setMsg('已開啟分享面板，請確認備份檔已存好。' + backup.warning)
      } else {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = filename
        a.click()
        URL.revokeObjectURL(a.href)
        setMsg('已匯出備份檔。' + backup.warning)
      }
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
    <section className="card">
      <h2>資料備份</h2>
      <p className="muted">所有資料只存在這台裝置的瀏覽器裡。匯入會取代目前資料，請先匯出一份備份。</p>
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
