import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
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
