import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { BackupError, exportBackup, parseBackup, restoreBackup } from '../backup'
import { rememberExport, useBackupStatus } from '../backupStatus'
import { useLocalDay } from '../hooks'
import { ymd } from '../nutrition'

type BackupDownload = { url: string; filename: string; exportedAt: string; warning: string }

function canShareFile(file: File) {
  try {
    return window.matchMedia('(pointer: coarse)').matches && typeof navigator.share === 'function'
      && navigator.canShare?.({ files: [file] })
  } catch {
    return false
  }
}

/** 獨立於個人資料與計畫。設定損壞時，錯誤畫面仍可載入這個還原入口。 */
export function BackupPanel({ onRestore, activityDates = [] }: {
  onRestore?: () => void; activityDates?: string[]
}) {
  const { day } = useLocalDay()
  const { label, due, count } = useBackupStatus(day, activityDates)
  const fileRef = useRef<HTMLInputElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const linkRef = useRef<HTMLAnchorElement>(null)
  const [download, setDownload] = useState<BackupDownload>()
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  // 保留同一份檔案供手動下載，直到換檔、匯入或離開設定頁。
  useEffect(() => {
    if (download) return () => URL.revokeObjectURL(download.url)
  }, [download])

  useLayoutEffect(() => {
    if (msg) resultRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [msg, download, label])

  function recordExport(file: BackupDownload, message: string) {
    const note = file.warning || (rememberExport(file.exportedAt) ? '' : '瀏覽器無法儲存匯出時間。')
    setMsg(message + note)
  }

  async function exportData() {
    setBusy(true)
    setDownload(undefined)
    setMsg('正在準備備份…')
    try {
      const { file, warning } = await exportBackup()
      if (!fileRef.current) return
      const filename = `fitness-backup-${ymd(new Date(file.exportedAt))}.json`
      const json = new File([JSON.stringify(file, null, 2)], filename, { type: 'application/json' })
      const ready = { url: URL.createObjectURL(json), filename, exportedAt: file.exportedAt, warning }
      if (canShareFile(json)) {
        setDownload(ready)
        try {
          await navigator.share({ files: [json], title: '健身日誌備份' })
          recordExport(ready, '已交給分享工具，請確認檔案已存好。')
        } catch (error) {
          setMsg(error instanceof DOMException && error.name === 'AbortError'
            ? '已取消匯出。需要時可直接下載。' : '分享未完成，請改用下方連結下載。')
        }
      } else {
        // 自動下載和手動重試共用畫面上的連結，瀏覽器未觸發點擊時仍可操作。
        flushSync(() => {
          setDownload(ready)
          setMsg('備份檔已建立，請點下方連結下載。')
        })
        linkRef.current?.click()
      }
    } catch {
      setMsg(linkRef.current ? '自動下載未完成，請點下方連結下載。' : '備份未完成，請確認瀏覽器儲存權限並重試。')
    } finally {
      setBusy(false)
    }
  }

  async function importData(file: File) {
    setBusy(true)
    setDownload(undefined)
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
    <section className="card backup-panel" aria-label="資料備份">
      <h2>資料備份</h2>
      {(label || due) && <div className={due ? 'backup-stamp due' : 'backup-stamp'}>
        {label && <strong>{label}</strong>}
        {due && <span>已累積 {count} 天紀錄，建議匯出備份。</span>}
      </div>}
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
      {msg && <div className="backup-result" ref={resultRef}>
        <div role="status">{msg}</div>
        {download && <a ref={linkRef} href={download.url} download={download.filename}
          onClick={() => recordExport(download, '已送出下載要求，請查看瀏覽器的下載項目。')}>
          下載 {download.filename}
        </a>}
      </div>}
    </section>
  )
}
