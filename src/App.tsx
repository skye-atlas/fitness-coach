import { useEffect, useState } from 'react'
import { detachLayers, hasLayers, setRootHandler } from './back'
import Home from './pages/Home'
import Diet from './pages/Diet'
import Training from './pages/Training'
import Body from './pages/Body'
import SettingsPage from './pages/Settings'
import { Icon, type IconName } from './components'

const TABS = [
  { key: 'home', label: '首頁' },
  { key: 'diet', label: '飲食' },
  { key: 'training', label: '訓練' },
  { key: 'body', label: '體態' },
  { key: 'settings', label: '設定' },
] as const

type TabKey = (typeof TABS)[number]['key']

export default function App() {
  const [tab, setTab] = useState<TabKey>('home')
  // 從「昨天記完了嗎」等提示打開飲食頁時，要直接看的那一天
  const [dietDate, setDietDate] = useState<string>()
  // 分頁切換記進瀏覽紀錄：系統的返回手勢／返回鍵會回到上一個分頁
  useEffect(() => {
    history.replaceState({ tab: 'home' }, '')
    setRootHandler((state) => {
      const s = state as { tab?: TabKey; date?: string } | null
      const t = s?.tab
      setDietDate(s?.date)
      setTab(TABS.some((x) => x.key === t) ? t! : 'home')
      window.scrollTo({ top: 0, behavior: 'instant' })
    })
    return () => setRootHandler(null)
  }, [])
  const navigate = (next: TabKey, date?: string) => {
    if (next !== tab) {
      // 還有子畫面開著（例如新增餐點）就直接取代它那一格，避免返回時回到已經不存在的畫面
      if (hasLayers()) {
        detachLayers()
        history.replaceState({ tab: next, date }, '')
      } else {
        history.pushState({ tab: next, date }, '')
      }
      setDietDate(date)
    }
    setTab(next)
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  return (
    <div className="app">
      <main id="main-content" key={tab}>
        {tab === 'home' && <Home onNavigate={navigate} />}
        {tab === 'diet' && <Diet initialDate={dietDate} />}
        {tab === 'training' && <Training />}
        {tab === 'body' && <Body onOpenDay={(date) => navigate('diet', date)} />}
        {tab === 'settings' && <SettingsPage />}
      </main>
      <nav className="tabs" aria-label="主要導覽">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={tab === t.key ? 'on' : ''} aria-current={tab === t.key ? 'page' : undefined} onClick={() => navigate(t.key)}>
            <span className="tab-icon"><Icon name={t.key as IconName} size={27} /></span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}
