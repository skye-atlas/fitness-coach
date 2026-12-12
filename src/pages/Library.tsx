import { useEffect, useMemo, useState } from 'react'
import { db, MUSCLES, type Exercise } from '../db'
import {
  CATEGORY_ZH, CURATED, EQUIPMENT_ZH, equipmentOf, LEVEL_ZH, loadLibrary, localImage, MUSCLE_ZH, muscleOf, SOURCE,
  type LibExercise,
} from '../data/exerciseLib'
import { ExercisePreview } from '../WorkoutPlayer'

const PAGE = 40

export default function Library({ exercises }: { exercises: Exercise[] }) {
  const [lib, setLib] = useState<LibExercise[] | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [muscle, setMuscle] = useState('')
  const [equipment, setEquipment] = useState('')
  const [category, setCategory] = useState('')
  const [curatedOnly, setCuratedOnly] = useState(true)
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)

  useEffect(() => {
    loadLibrary().then(setLib, (e) => setError(e instanceof Error ? e.message : '載入失敗'))
  }, [])

  const added = useMemo(() => new Map(exercises.filter((e) => e.media).map((e) => [e.media!, e])), [exercises])

  const results = useMemo(() => {
    if (!lib) return []
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return lib
      .filter((e) => {
        if (curatedOnly && !CURATED[e.id]) return false
        if (category && e.category !== category) return false
        if (muscle && muscleOf(e) !== muscle) return false
        if (equipment && (e.equipment ?? '') !== equipment) return false
        const hay = `${CURATED[e.id] ?? ''} ${e.name}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
      // 精選動作排前面，其餘依名稱
      .sort((a, b) => Number(!!CURATED[b.id]) - Number(!!CURATED[a.id]) || a.name.localeCompare(b.name))
  }, [lib, q, muscle, equipment, category, curatedOnly])

  useEffect(() => setLimit(PAGE), [q, muscle, equipment, category, curatedOnly])

  async function add(e: LibExercise) {
    if (added.has(e.id)) return
    await db.exercises.add({ name: CURATED[e.id] ?? e.name, nameEn: e.name, muscle: muscleOf(e), media: e.id })
  }

  return (
    <>
      <section className="card">
        <h2>動作庫</h2>
        <input
          type="search"
          placeholder="搜尋中文或英文名稱，例如：臀推、row"
          aria-label="搜尋動作"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="grid3" style={{ marginTop: 10 }}>
          <label className="field">
            肌群
            <select value={muscle} onChange={(e) => setMuscle(e.target.value)}>
              <option value="">全部</option>
              {MUSCLES.map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
          <label className="field">
            器材
            <select value={equipment} onChange={(e) => setEquipment(e.target.value)}>
              <option value="">全部</option>
              {Object.entries(EQUIPMENT_ZH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field">
            類型
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">全部</option>
              {Object.entries(CATEGORY_ZH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <label className="row" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={curatedOnly} onChange={(e) => setCuratedOnly(e.target.checked)} />
          <span>只看精選動作（有中文名稱，圖片可離線顯示）</span>
        </label>
        <p className="muted" style={{ marginTop: 8 }} role="status">
          {error ? error : lib ? `符合 ${results.length} 個動作（完整資料庫共 ${lib.length} 個）` : '載入動作資料中…'}
        </p>
      </section>

      {results.slice(0, limit).map((e) => {
        const mine = added.get(e.id)
        const open = openId === e.id
        const zh = CURATED[e.id]
        return (
          <section key={e.id} className="card lib-item" style={open ? { borderColor: 'var(--accent)' } : undefined}>
            <div className="row">
              <button type="button" className="lib-head grow" aria-expanded={open} onClick={() => setOpenId(open ? null : e.id)}>
                {zh ? (
                  <img className="lib-thumb" src={localImage(e.id, 0)} alt="" loading="lazy" width={56} height={56} />
                ) : (
                  <span className="lib-thumb lib-thumb--none" aria-hidden="true">EN</span>
                )}
                <span className="grow">
                  <strong>{zh ?? e.name}</strong>
                  <span className="sub">
                    {[zh && e.name, muscleOf(e), equipmentOf(e), LEVEL_ZH[e.level]].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
              {mine ? (
                <span className="pill">已加入</span>
              ) : (
                <button className="btn small" onClick={() => add(e)} aria-label={`把${zh ?? e.name}加入我的動作`}>＋ 加入</button>
              )}
            </div>
            {open && (
              <div className="lib-detail">
                <ExercisePreview exercise={{ name: zh ?? e.name, nameEn: e.name, media: e.id }} />
                <p className="muted" style={{ marginTop: 10 }}>
                  主要肌群：{e.primaryMuscles.map((m) => MUSCLE_ZH[m] ?? m).join('、')}
                  {e.secondaryMuscles.length > 0 && ` · 次要肌群：${[...new Set(e.secondaryMuscles.map((m) => MUSCLE_ZH[m] ?? m))].join('、')}`}
                  {e.mechanic && ` · ${e.mechanic === 'compound' ? '複合動作' : '孤立動作'}`}
                  {` · ${CATEGORY_ZH[e.category] ?? e.category}`}
                </p>
                {e.instructions.length > 0 && (
                  <>
                    <h3>操作說明（原始英文）</h3>
                    <ol className="lib-steps" lang="en">
                      {e.instructions.map((s, i) => <li key={i}>{s}</li>)}
                    </ol>
                  </>
                )}
                {!zh && <p className="note">這個動作尚未人工對照中文名稱，圖片需要連上網路才會顯示。加入後可以到訓練紀錄中使用。</p>}
              </div>
            )}
          </section>
        )
      })}

      {results.length > limit && (
        <button className="btn block" style={{ marginBottom: 12 }} onClick={() => setLimit(limit + PAGE)}>
          顯示更多（還有 {results.length - limit} 個）
        </button>
      )}

      <p className="note" style={{ textAlign: 'center' }}>
        動作資料與照片來自 <a href={SOURCE.url} target="_blank" rel="noreferrer">{SOURCE.name}</a>（{SOURCE.license}）。姿勢與重量請以教練指導為準。
      </p>
    </>
  )
}
