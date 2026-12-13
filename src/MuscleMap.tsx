import { useState } from 'react'
import bodyMap from './data/bodyMap.json'
import { MUSCLES } from './db'

/**
 * 正背面肌群圖。人體輪廓與各肌群的 SVG 路徑來自 react-native-body-highlighter（MIT 授權），
 * 授權條文見 src/data/bodyMap.LICENSE.txt；這裡只把它的肌群分類對應到 App 的九個肌群。
 */

type Gender = 'female' | 'male'
type Side = 'front' | 'back'
interface Figure {
  viewBox: string
  outline: string
  // 每個部位由多段獨立路徑組成（左右側、多塊肌肉）；來源的路徑以相對座標起筆，不能串接成一條
  parts: { slug: string; d: string[] }[]
}
const BODY = bodyMap as Record<Gender, Record<Side, Figure>>

// 圖上的肌群 → App 的肌群。沒列到的部位（頭、手、腳、膝、內收肌等）只畫出來，不能點選
const SLUG_TO_MUSCLE: Record<string, string> = {
  chest: '胸部',
  abs: '核心',
  obliques: '核心',
  deltoids: '肩部',
  biceps: '手臂',
  triceps: '手臂',
  forearm: '手臂',
  trapezius: '背部',
  'upper-back': '背部',
  'lower-back': '背部',
  gluteal: '臀部',
  quadriceps: '股四頭肌',
  hamstring: '腿後側',
  calves: '小腿',
  tibialis: '小腿',
}

const GENDER_KEY = 'muscle-map-gender'

function shade(count: number) {
  if (count >= 8) return '#46765a'
  if (count >= 4) return '#86b86e'
  if (count > 0) return '#c7e49b'
  return 'var(--accent-soft)'
}

export default function MuscleMap({ weekly }: { weekly: Map<string, number> }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [gender, setGender] = useState<Gender>(() => (localStorage.getItem(GENDER_KEY) === 'male' ? 'male' : 'female'))

  function chooseGender(g: Gender) {
    setGender(g)
    localStorage.setItem(GENDER_KEY, g)
  }

  function figure(label: string, side: Side) {
    const fig = BODY[gender][side]
    return (
      <div className="muscle-figure" key={side}>
        <span>{label}</span>
        <svg viewBox={fig.viewBox} role="group" aria-label={`${label}肌群圖`}>
          {fig.parts.map(({ slug, d }) => {
            const muscle = SLUG_TO_MUSCLE[slug]
            if (!muscle) {
              return (
                <g key={slug} className={slug === 'hair' ? 'body-hair' : 'body-part'}>
                  {d.map((p, i) => <path key={i} d={p} />)}
                </g>
              )
            }
            const count = weekly.get(muscle) ?? 0
            return (
              <g
                key={slug}
                role="button"
                tabIndex={0}
                aria-label={`${muscle}，近 7 天 ${count} 組`}
                aria-pressed={selected === muscle}
                className={`muscle-region ${selected === muscle ? 'selected' : ''}`}
                onClick={() => setSelected(muscle)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setSelected(muscle)
                  }
                }}
              >
                <title>{muscle}：{count} 組</title>
                {d.map((p, i) => <path key={i} d={p} fill={shade(count)} />)}
              </g>
            )
          })}
          <path d={fig.outline} className="body-outline" />
        </svg>
      </div>
    )
  }

  return (
    <div className="muscle-map">
      <div className="muscle-figures">{figure('正面', 'front')}{figure('背面', 'back')}</div>
      <p className="muscle-selection" role="status">
        {selected ? `${selected}：近 7 天 ${weekly.get(selected) ?? 0} 組` : '點選肌群，查看近 7 天記錄組數。'}
      </p>
      <div className="muscle-key"><span>0 組</span><i /><i /><i /><span>8 組以上</span></div>
      <p className="note">顏色只代表近 7 天記錄組數，不代表疲勞或恢復程度。</p>
      <div className="muscle-counts">
        {MUSCLES.map((m) => (
          <button key={m} type="button" className={selected === m ? 'selected' : ''} onClick={() => setSelected(m)}>
            {m}<strong>{weekly.get(m) ?? 0} 組</strong>
          </button>
        ))}
      </div>
      <div className="muscle-gender" role="group" aria-label="人體圖樣式">
        <span>人體圖</span>
        {(['female', 'male'] as const).map((g) => (
          <button key={g} type="button" aria-pressed={gender === g} className={gender === g ? 'selected' : ''} onClick={() => chooseGender(g)}>
            {g === 'female' ? '女性' : '男性'}
          </button>
        ))}
      </div>
    </div>
  )
}
