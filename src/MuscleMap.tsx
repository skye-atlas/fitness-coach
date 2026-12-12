import { useState } from 'react'
import { MUSCLES } from './db'

type Region = { muscle: string; paths: string[] }

const front: Region[] = [
  { muscle: '肩部', paths: ['M36 42q7-4 12 3l-3 15-10-4Z', 'M72 45q5-7 12-3l1 14-10 4Z'] },
  { muscle: '胸部', paths: ['M48 47q12-4 24 0l-2 18q-10 5-20 0Z'] },
  { muscle: '手臂', paths: ['M31 59q5-3 11 0l-3 39-9-2Z', 'M78 59q6-3 11 0l1 37-9 2Z'] },
  { muscle: '核心', paths: ['M49 68q11 4 22 0l2 34H47Z'] },
  { muscle: '股四頭肌', paths: ['M46 117h13l-2 48-10-2Z', 'M61 117h13l-1 46-10 2Z'] },
]
const back: Region[] = [
  { muscle: '肩部', paths: ['M36 42q7-4 12 3l-3 15-10-4Z', 'M72 45q5-7 12-3l1 14-10 4Z'] },
  { muscle: '背部', paths: ['M47 47q13-5 26 0l-2 42-11 10-11-10Z'] },
  { muscle: '手臂', paths: ['M31 59q5-3 11 0l-3 39-9-2Z', 'M78 59q6-3 11 0l1 37-9 2Z'] },
  { muscle: '臀部', paths: ['M47 101q13-4 26 0l2 17q-15 9-30 0Z'] },
  { muscle: '腿後側', paths: ['M46 121h13l-2 44-10-2Z', 'M61 121h13l-1 42-10 2Z'] },
]

function shade(count: number) {
  if (count >= 8) return '#46765a'
  if (count >= 4) return '#86b86e'
  if (count > 0) return '#c7e49b'
  return 'var(--accent-soft)'
}

export default function MuscleMap({ weekly }: { weekly: Map<string, number> }) {
  const [selected, setSelected] = useState<string | null>(null)
  function figure(label: string, regions: Region[]) {
    return (
      <div className="muscle-figure" key={label}>
        <span>{label}</span>
        <svg viewBox="0 0 120 190" role="group" aria-label={`${label}肌群圖`}>
          <circle cx="60" cy="20" r="11" className="body-outline" />
          <path d="M51 34q9 5 18 0l15 7q8 2 11 13l5 43-9 2-10-37-6 43 1 12-2 51-11 2-3-47-3 47-11-2-2-51 1-12-6-43-10 37-9-2 5-43q3-11 11-13Z" className="body-outline" />
          {regions.map(({ muscle, paths }) => (
            <g key={muscle} role="button" tabIndex={0} aria-label={`${muscle}，本週 ${weekly.get(muscle) ?? 0} 組`} aria-pressed={selected === muscle}
              className={`muscle-region ${selected === muscle ? 'selected' : ''}`}
              onClick={() => setSelected(muscle)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(muscle) } }}>
              <title>{muscle}：{weekly.get(muscle) ?? 0} 組</title>
              {paths.map((d, i) => <path key={i} d={d} fill={shade(weekly.get(muscle) ?? 0)} />)}
            </g>
          ))}
        </svg>
      </div>
    )
  }
  return (
    <div className="muscle-map">
      <div className="muscle-figures">{figure('正面', front)}{figure('背面', back)}</div>
      <p className="muscle-selection" role="status">{selected ? `${selected}：本週 ${weekly.get(selected) ?? 0} 組` : '點選肌群，查看本週記錄組數。'}</p>
      <div className="muscle-key"><span>0 組</span><i /><i /><i /><span>8 組以上</span></div>
      <p className="note">顏色只代表本週記錄組數，不代表疲勞或恢復程度。</p>
      <div className="muscle-counts">{MUSCLES.map((m) => <button key={m} type="button" className={selected === m ? 'selected' : ''} onClick={() => setSelected(m)}>{m}<strong>{weekly.get(m) ?? 0} 組</strong></button>)}</div>
    </div>
  )
}
