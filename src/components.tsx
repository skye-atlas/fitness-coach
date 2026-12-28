import { useEffect, useState } from 'react'
import { r0, r1, type Macros } from './nutrition'

export type IconName = 'home' | 'diet' | 'training' | 'body' | 'settings' | 'plus' | 'trash' | 'previous' | 'next'

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  const stickerNames: Partial<Record<IconName, string>> = {
    home: 'plant', diet: 'food', training: 'training', body: 'body', settings: 'settings',
  }
  if (stickerNames[name]) return <img src={`${import.meta.env.BASE_URL}sticker-icons/${stickerNames[name]}.svg`} width={size} height={size} alt="" aria-hidden="true" />
  const shared = { viewBox: '0 0 32 32', width: size, height: size, 'aria-hidden': true as const, focusable: false as const }
  if (name === 'home') return <svg {...shared}><path d="M4 14.5 15.1 4.8a1.5 1.5 0 0 1 1.8 0L28 14.5l-2.8 3.6L16 10.5 6.8 18.1Z" fill="#E9A065" /><path d="M7 15.3 16 8l9 7.3V26a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2Z" fill="#77B989" /><path d="M13 28v-8.1a3 3 0 0 1 6 0V28Z" fill="#FFF0CA" /><circle cx="20.7" cy="18.8" r="1.1" fill="#E9A065" /></svg>
  if (name === 'diet') return <svg {...shared}><path d="M7 15c-.3-4.6 3.2-8 7.4-8 2.1 0 3.9.8 5 2.2 1.1-1.3 2.8-1.9 4.2-1.2 2 1 2.6 3.9 1.1 6Z" fill="#FFE2AE" /><path d="M4 15.5h24c-.4 8-5.1 12.5-12 12.5S4.4 23.5 4 15.5Z" fill="#E78E78" /><path d="M7 16.5h18c-1 4.7-4.2 7.3-9 7.3s-8-2.6-9-7.3Z" fill="#F7B497" /><ellipse cx="16" cy="15.5" rx="12" ry="2.1" fill="#FFF1CC" /><circle cx="12" cy="11.7" r="1.4" fill="#81B98B" /><circle cx="20" cy="12.4" r="1.2" fill="#81B98B" /></svg>
  if (name === 'training') return <svg {...shared}><rect x="8" y="13.2" width="16" height="5.6" rx="2.8" fill="#E2B455" /><rect x="3" y="9.5" width="6" height="13" rx="2.4" fill="#8872BB" /><rect x="23" y="9.5" width="6" height="13" rx="2.4" fill="#8872BB" /><rect x="6.5" y="7" width="4.5" height="18" rx="2.2" fill="#B39BDD" /><rect x="21" y="7" width="4.5" height="18" rx="2.2" fill="#B39BDD" /><path d="M8.5 11v10M23.5 11v10" stroke="#D8C8F3" strokeWidth="1.2" strokeLinecap="round" /></svg>
  if (name === 'body') return <svg {...shared}><rect x="5" y="3" width="22" height="26" rx="5" fill="#B8A6E6" /><path d="M9 9h14v14H9Z" fill="#F2EAFE" /><path d="m10.5 19 4-4 2.8 2.2 4.2-5.2" fill="none" stroke="#E77E8D" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /><circle cx="21.5" cy="12" r="2" fill="#E77E8D" /><path d="M11 25h10" stroke="#7D69B4" strokeWidth="1.7" strokeLinecap="round" /></svg>
  if (name === 'settings') return <svg {...shared}><path d="M13 3h6l.7 3.2 2.7 1.1 2.8-1.8 4.2 4.2-1.8 2.8 1.1 2.7L32 16v.1l-3.3.7-1.1 2.7 1.8 2.8-4.2 4.2-2.8-1.8-2.7 1.1L19 29h-6l-.7-3.2-2.7-1.1-2.8 1.8-4.2-4.2 1.8-2.8-1.1-2.7L0 16l3.3-.8 1.1-2.7-1.8-2.8 4.2-4.2 2.8 1.8 2.7-1.1Z" fill="#80BA94" /><circle cx="16" cy="16" r="7.2" fill="#F7D97C" /><circle cx="16" cy="16" r="3.2" fill="#FFF4D0" /></svg>
  if (name === 'trash') return <svg {...shared}><path d="M8 10h16l-1.2 17a2 2 0 0 1-2 1.8h-9.6a2 2 0 0 1-2-1.8Z" fill="#E78E78" /><rect x="6" y="6.5" width="20" height="4" rx="2" fill="#BA5137" /><path d="M12 6V4.4A2.4 2.4 0 0 1 14.4 2h3.2A2.4 2.4 0 0 1 20 4.4V6" fill="none" stroke="#BA5137" strokeWidth="2.5" /><path d="M13 15v8m6-8v8" stroke="#FFF1DC" strokeWidth="2" strokeLinecap="round" /></svg>
  if (name === 'previous' || name === 'next') return <svg {...shared}><circle cx="16" cy="16" r="13" fill="#D8F0D9" /><path d={name === 'previous' ? 'm19 8-8 8 8 8' : 'm13 8 8 8-8 8'} fill="#286F4B" /></svg>
  return <svg {...shared}><circle cx="16" cy="16" r="13" fill="#80BA94" /><circle cx="16" cy="16" r="9" fill="#D8F0D9" /><path d="M16 11v10m-5-5h10" stroke="#286F4B" strokeWidth="2.7" strokeLinecap="round" /></svg>
}

export function PageTitle({ icon, title }: { icon: IconName; title: string }) {
  return <header className={`page-title page-title--${icon}`}><span className="page-title-icon"><Icon name={icon} size={32} /></span><h1>{title}</h1></header>
}

/** 數字輸入：內部保留文字狀態，避免輸入小數點或清空時被重設 */
export function NumInput(props: {
  value: number
  onChange: (n: number) => void
  step?: number
  min?: number
  className?: string
  ariaLabel?: string
}) {
  const { value, onChange, step, min = 0, className, ariaLabel } = props
  const [text, setText] = useState(String(value))
  useEffect(() => {
    setText((t) => (Number(t) === value ? t : String(value)))
  }, [value])
  return (
    <input
      type="number"
      inputMode="decimal"
      className={className}
      aria-label={ariaLabel}
      step={step}
      min={min}
      value={text}
      // 欄位是 0 時點進去先清空：不然很容易接著打成「025」，或忘了刪掉 0
      onFocus={() => { if (Number(text) === 0) setText('') }}
      // 沒填就離開：顯示回目前的數值
      onBlur={() => { if (text.trim() === '') setText(String(value)) }}
      onChange={(e) => {
        setText(e.target.value)
        const n = parseFloat(e.target.value)
        onChange(Number.isFinite(n) ? n : 0)
      }}
    />
  )
}

export function Bar({ value, max, color }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div className="bar">
      <div className="bar-fill" style={{ width: `${pct}%`, background: color }} />
    </div>
  )
}

export function ProgressRing({ value, max }: { value: number; max: number }) {
  const radius = 46
  const circumference = 2 * Math.PI * radius
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  return (
    <div className="progress-ring" role="img" aria-label={`今日已攝取 ${r0(value)}，目標 ${r0(max)} 大卡`}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r={radius} className="ring-track" />
        <circle cx="60" cy="60" r={radius} className="ring-value" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - pct)} />
      </svg>
      <div className="ring-center"><strong>{r0(value)}</strong><span>已攝取 kcal</span></div>
    </div>
  )
}

export function MacroStats({ m }: { m: Macros }) {
  return (
    <div className="grid4">
      <Stat label="熱量" value={r0(m.kcal)} unit="kcal" />
      <Stat label="蛋白質" value={r1(m.protein)} unit="g" />
      <Stat label="碳水" value={r1(m.carbs)} unit="g" />
      <Stat label="脂肪" value={r1(m.fat)} unit="g" />
    </div>
  )
}

export function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {value}
        {unit && <span className="stat-unit"> {unit}</span>}
      </div>
    </div>
  )
}

export function Seg<T extends string>(props: {
  options: { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="seg" role="tablist">
      {props.options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === props.value}
          className={o.value === props.value ? 'on' : ''}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export interface Series {
  color: string
  points: { x: number; y: number }[]
  dots?: boolean
  dashed?: boolean
}

export function LineChart({ series, xLabels }: { series: Series[]; xLabels: [string, string] }) {
  const all = series.flatMap((s) => s.points)
  if (all.length < 2) return <p className="muted">至少需要兩筆資料才能畫出趨勢。</p>
  const W = 340, H = 170, pl = 36, pr = 10, pt = 10, pb = 22
  const minX = Math.min(...all.map((p) => p.x))
  const maxX = Math.max(...all.map((p) => p.x), minX + 1)
  const minY = Math.floor(Math.min(...all.map((p) => p.y)) - 0.3)
  const maxY = Math.ceil(Math.max(...all.map((p) => p.y)) + 0.3)
  const sx = (x: number) => pl + ((x - minX) / (maxX - minX)) * (W - pl - pr)
  const sy = (y: number) => pt + (1 - (y - minY) / (maxY - minY)) * (H - pt - pb)
  const ticks = [minY, (minY + maxY) / 2, maxY]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="趨勢圖">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pl} x2={W - pr} y1={sy(t)} y2={sy(t)} className="grid-line" />
          <text x={pl - 6} y={sy(t) + 4} textAnchor="end" className="axis">{r1(t)}</text>
        </g>
      ))}
      <text x={pl} y={H - 5} className="axis">{xLabels[0]}</text>
      <text x={W - pr} y={H - 5} textAnchor="end" className="axis">{xLabels[1]}</text>
      {series.map((s, i) => (
        <g key={i}>
          {!s.dots && (
            <polyline
              fill="none"
              stroke={s.color}
              strokeWidth={2.2}
              strokeDasharray={s.dashed ? '5 4' : undefined}
              strokeLinejoin="round"
              points={s.points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')}
            />
          )}
          {s.dots && s.points.map((p, j) => <circle key={j} cx={sx(p.x)} cy={sy(p.y)} r={2.6} fill={s.color} />)}
        </g>
      ))}
    </svg>
  )
}
