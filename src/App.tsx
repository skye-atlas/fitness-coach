import { useState } from 'react'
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
  const navigate = (next: TabKey) => {
    setTab(next)
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  return (
    <div className="app">
      <main id="main-content" key={tab}>
        {tab === 'home' && <Home onNavigate={navigate} />}
        {tab === 'diet' && <Diet />}
        {tab === 'training' && <Training />}
        {tab === 'body' && <Body />}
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
