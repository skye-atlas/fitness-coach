import { BackupPanel } from './pages/BackupPanel'
import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

// 舊版留下的異常資料若使首頁無法呈現，仍可匯出或用有效的備份復原。
class RecoveryBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <div className="app"><main>
      <section className="card">
        <h1>無法開啟頁面</h1>
        <p role="alert">請先重新載入。如果仍無法開啟，請先匯出目前資料，再選擇可用的備份還原。</p>
        <button className="btn" onClick={() => location.reload()}>重新載入</button>
      </section>
      <BackupPanel onRestore={() => location.reload()} />
    </main></div>
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RecoveryBoundary><App /></RecoveryBoundary>
  </StrictMode>,
)

// 離線支援只在正式建置啟用，避免開發時被快取干擾
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {})
  })
}

// 請瀏覽器把資料標記為「持久儲存」，降低空間不足時被自動清除的機率（瀏覽器可能拒絕）
navigator.storage?.persist?.().catch(() => {})
