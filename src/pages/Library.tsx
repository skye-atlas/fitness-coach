import { useEffect, useMemo, useState } from 'react'
import { Seg } from '../components'
import { db, MUSCLES, type Exercise, type WorkoutSession, type WorkoutSet } from '../db'
import {
  CATEGORY_ZH, CURATED, EQUIPMENT_ZH, equipmentOf, LEVEL_ZH, loadLibrary, localImage, MUSCLE_ZH, muscleOf, SOURCE,
  type LibExercise,
} from '../data/exerciseLib'
import { ExercisePreview } from '../WorkoutPlayer'

const PAGE = 40

/** 一次訓練中某個動作的組數摘要：各組相同時寫成「40 kg × 12 次 × 3 組」，否則逐組列出 */
function setsText(sets: WorkoutSet[]): string {
  if (!sets.length) return ''
  const same = sets.every((s) => s.weight === sets[0].weight && s.reps === sets[0].reps)
  return same
    ? `${sets[0].weight} kg × ${sets[0].reps} 次 × ${sets.length} 組`
    : sets.map((s) => `${s.weight}kg×${s.reps}`).join('、')
}

/** 肌群識別色：只用來分辨肌群，和肌群熱圖的訓練量深淺無關 */
const MUSCLE_COLOR: Record<string, string> = {
  胸部: '#ffc9c2', 背部: '#bfd9ff', 肩部: '#ffe08a', 臀部: '#ffc4de', 股四頭肌: '#c9ecb4',
  腿後側: '#a8e6d4', 手臂: '#dccbff', 核心: '#ffd3a3', 小腿: '#cfe3ea',
}

function MuscleTag({ muscle }: { muscle: string }) {
  return <span className="mtag" style={{ background: MUSCLE_COLOR[muscle] ?? 'var(--accent-soft)' }}>{muscle}</span>
}

/** 一列可橫向滑動的肌群按鈕，取代下拉選單 */
function MuscleChips({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <div className="chips" role="group" aria-label="依肌群篩選">
      {['', ...MUSCLES].map((m) => (
        <button
          key={m}
          type="button"
          className="chip"
          aria-pressed={value === m}
          style={value === m && m ? { background: MUSCLE_COLOR[m] } : undefined}
          onClick={() => onChange(m)}
        >
          {m || '全部'}
        </button>
      ))}
    </div>
  )
}

function Thumb({ media, name }: { media?: string; name: string }) {
  return media && CURATED[media] ? (
    <img className="lib-thumb" src={localImage(media, 0)} alt="" loading="lazy" width={64} height={64} />
  ) : (
    <span className="lib-thumb lib-thumb--none" aria-hidden="true">{media ? 'EN' : name.slice(0, 1)}</span>
  )
}

function LibInfo({ e }: { e: LibExercise }) {
  return (
    <>
      <p className="muted" style={{ marginTop: 10 }}>
        主要肌群：{e.primaryMuscles.map((m) => MUSCLE_ZH[m] ?? m).join('、')}
        {e.secondaryMuscles.length > 0 && ` · 次要肌群：${[...new Set(e.secondaryMuscles.map((m) => MUSCLE_ZH[m] ?? m))].join('、')}`}
        {e.mechanic && ` · ${e.mechanic === 'compound' ? '複合動作' : '孤立動作'}`}
        {` · ${CATEGORY_ZH[e.category] ?? e.category}`}
      </p>
      {e.instructions.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary>操作說明（原始英文）</summary>
          <ol className="lib-steps" lang="en" style={{ marginTop: 8 }}>
            {e.instructions.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </details>
      )}
    </>
  )
}

export default function Library({ exercises, sessions }: { exercises: Exercise[]; sessions: WorkoutSession[] }) {
  const [tab, setTab] = useState<'mine' | 'explore'>('mine')
  const [lib, setLib] = useState<LibExercise[] | null>(null)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    loadLibrary().then(setLib, (e) => setError(e instanceof Error ? e.message : '載入失敗'))
  }, [])

  const mineCount = exercises.filter((e) => !e.archived).length

  return (
    <>
      <div className="subtabs" role="tablist">
        {([['mine', `我的動作 ${mineCount}`], ['explore', '探索動作']] as const).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => { setTab(value); setFeedback('') }}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'mine' ? (
        <Mine exercises={exercises} sessions={sessions} lib={lib} feedback={feedback} setFeedback={setFeedback} onExplore={() => setTab('explore')} />
      ) : (
        <Explore exercises={exercises} lib={lib} error={error} feedback={feedback} setFeedback={setFeedback} />
      )}
      <p className="note" style={{ textAlign: 'center' }}>
        動作資料與照片來自 <a href={SOURCE.url} target="_blank" rel="noreferrer">{SOURCE.name}</a>（{SOURCE.license}）。
      </p>
    </>
  )
}

// ── 我的動作 ─────────────────────────────────────────────

function Mine({ exercises, sessions, lib, feedback, setFeedback, onExplore }: {
  exercises: Exercise[]
  sessions: WorkoutSession[]
  lib: LibExercise[] | null
  feedback: string
  setFeedback: (s: string) => void
  onExplore: () => void
}) {
  const [q, setQ] = useState('')
  const [muscle, setMuscle] = useState('')
  const [openId, setOpenId] = useState<number | null>(null)

  /** 每個動作的訓練歷史，新到舊；一次訓練一筆 */
  const history = useMemo(() => {
    const out = new Map<number, { date: string; sets: WorkoutSet[] }[]>()
    for (const s of [...sessions].sort((a, b) => b.date.localeCompare(a.date))) {
      const bySession = new Map<number, WorkoutSet[]>()
      for (const set of s.sets) bySession.set(set.exerciseId, [...(bySession.get(set.exerciseId) ?? []), set])
      for (const [id, sets] of bySession) out.set(id, [...(out.get(id) ?? []), { date: s.date, sets }])
    }
    return out
  }, [sessions])

  const lastDate = (e: Exercise) => history.get(e.id)?.[0]?.date ?? ''
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const list = exercises
    .filter((e) => !e.archived && (!muscle || e.muscle === muscle))
    .filter((e) => words.every((w) => `${e.name} ${e.nameEn ?? ''}`.toLowerCase().includes(w)))
    // 最近練過的排前面，沒練過的依名稱
    .sort((a, b) => lastDate(b).localeCompare(lastDate(a)) || a.name.localeCompare(b.name, 'zh-Hant'))
  const removed = exercises.filter((e) => e.archived)

  async function setArchived(e: Exercise, archived: boolean) {
    await db.exercises.update(e.id, { archived })
    setOpenId(null)
    setFeedback(archived ? `已從我的動作移除「${e.name}」，訓練紀錄仍保留。` : `已把「${e.name}」加回我的動作。`)
  }

  return (
    <>
      <div role="status" className="lib-status">{feedback}</div>
      <input type="search" placeholder="搜尋我的動作" aria-label="搜尋我的動作" value={q} onChange={(e) => setQ(e.target.value)} />
      <MuscleChips value={muscle} onChange={setMuscle} />

      <section className="card lib-list">
        {list.map((e) => {
          const open = openId === e.id
          const past = history.get(e.id) ?? []
          const info = open && e.media ? lib?.find((x) => x.id === e.media) : undefined
          return (
            <div key={e.id} className="lib-row">
              <button type="button" className="lib-head" aria-expanded={open} onClick={() => setOpenId(open ? null : e.id)}>
                <Thumb media={e.media} name={e.name} />
                <span className="grow">
                  <strong>{e.name}</strong>
                  <span className="lib-meta">
                    <MuscleTag muscle={e.muscle} />
                    {e.noAuto && <span className="sub">不自動排入</span>}
                  </span>
                  <span className={past.length ? 'lib-last' : 'sub'}>
                    {past.length ? `${past[0].date.slice(5)}　${setsText(past[0].sets)}` : '尚未訓練'}
                  </span>
                </span>
                <span className="lib-chevron" aria-hidden="true">›</span>
              </button>
              {open && (
                <div className="lib-detail">
                  <ExercisePreview exercise={e} />
                  <label className="field" style={{ marginTop: 12 }}>
                    備註（訓練模式做到這個動作時會顯示）
                    <input
                      defaultValue={e.cue ?? ''}
                      placeholder="例：座椅第 3 格、用寬握把"
                      onBlur={(ev) => db.exercises.update(e.id, { cue: ev.target.value.trim() || undefined })}
                    />
                  </label>

                  <h3>最近紀錄</h3>
                  {past.length ? (
                    <ul className="list">
                      {past.slice(0, 3).map((p, i) => (
                        <li key={i}>
                          <span className="num muted" style={{ flex: 'none' }}>{p.date.slice(5)}</span>
                          <span className="grow">{setsText(p.sets)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">還沒有訓練紀錄。</p>
                  )}

                  {info && <LibInfo e={info} />}

                  <label className="row" style={{ marginTop: 12 }}>
                    <input type="checkbox" checked={!!e.noAuto} onChange={(ev) => db.exercises.update(e.id, { noAuto: ev.target.checked || undefined })} />
                    <span>不自動排入課表（仍可手動選用）</span>
                  </label>
                  <button type="button" className="btn small" style={{ marginTop: 12 }} onClick={() => setArchived(e, true)}>
                    從我的動作移除
                  </button>
                </div>
              )}
            </div>
          )
        })}
        {!list.length && <p className="muted" style={{ margin: 0 }}>{q || muscle ? '沒有符合的動作。' : '還沒有加入任何動作。'}</p>}
      </section>

      <button className="btn block" style={{ marginBottom: 12 }} onClick={onExplore}>＋ 探索更多動作</button>

      {removed.length > 0 && (
        <details className="card">
          <summary>已移除的動作（{removed.length}）</summary>
          <ul className="list" style={{ marginTop: 8 }}>
            {removed.map((e) => (
              <li key={e.id}>
                <span className="grow">
                  <strong>{e.name}</strong>
                  <div className="sub">{e.muscle}</div>
                </span>
                <button type="button" className="btn small" onClick={() => setArchived(e, false)}>加回</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

// ── 探索動作 ─────────────────────────────────────────────

function Explore({ exercises, lib, error, feedback, setFeedback }: {
  exercises: Exercise[]
  lib: LibExercise[] | null
  error: string
  feedback: string
  setFeedback: (s: string) => void
}) {
  const [q, setQ] = useState('')
  const [muscle, setMuscle] = useState('')
  const [equipment, setEquipment] = useState('')
  const [category, setCategory] = useState('')
  const [scope, setScope] = useState<'curated' | 'all'>('curated')
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)

  const added = useMemo(() => new Set(exercises.filter((e) => e.media && !e.archived).map((e) => e.media)), [exercises])
  const curatedCount = useMemo(() => lib?.filter((e) => CURATED[e.id]).length ?? Object.keys(CURATED).length, [lib])

  const results = useMemo(() => {
    if (!lib) return []
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return lib
      .filter((e) => {
        if (scope === 'curated' && !CURATED[e.id]) return false
        if (category && e.category !== category) return false
        if (muscle && muscleOf(e) !== muscle) return false
        if (equipment && (e.equipment ?? '') !== equipment) return false
        const hay = `${CURATED[e.id] ?? ''} ${e.name}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
      // 精選動作排前面，其餘依名稱
      .sort((a, b) => Number(!!CURATED[b.id]) - Number(!!CURATED[a.id]) || a.name.localeCompare(b.name))
  }, [lib, q, muscle, equipment, category, scope])

  useEffect(() => setLimit(PAGE), [q, muscle, equipment, category, scope])

  async function add(e: LibExercise) {
    const name = CURATED[e.id] ?? e.name
    setSavingId(e.id)
    try {
      await db.transaction('rw', db.exercises, async () => {
        const matches = db.exercises.filter((item) => item.media === e.id)
        // 以前加入過又移除的動作：恢復原本那一筆，紀錄與備註都接得回來
        if (await matches.first()) await matches.modify({ archived: false })
        else await db.exercises.add({ name, nameEn: e.name, muscle: muscleOf(e), media: e.id })
      })
      setFeedback(`已把「${name}」加入我的動作。`)
    } catch {
      setFeedback('更新失敗，請再試一次。')
    } finally {
      setSavingId(null)
    }
  }

  const shown = results.slice(0, limit)
  const moreCount = Number(!!equipment) + Number(!!category)
  const addButton = (e: LibExercise, name: string) =>
    added.has(e.id) ? (
      <span className="lib-added">✓ 已加入</span>
    ) : (
      <button type="button" className="btn small lib-add" disabled={savingId !== null} aria-label={`把${name}加入我的動作`} onClick={() => add(e)}>
        ＋ 加入
      </button>
    )

  return (
    <>
      <div role="status" className="lib-status">{feedback}</div>
      <Seg
        value={scope}
        onChange={setScope}
        options={[
          { value: 'curated', label: `精選 ${curatedCount}` },
          { value: 'all', label: `完整動作庫 ${lib?.length ?? '…'}` },
        ]}
      />
      <input
        type="search"
        placeholder="搜尋中文或英文名稱，例如：臀推、row"
        aria-label="搜尋動作"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <MuscleChips value={muscle} onChange={setMuscle} />
      <details className="lib-more">
        <summary>
          更多篩選{moreCount > 0 && `（已套用 ${moreCount} 項）`}
          <span className="muted" role="status">{error ? error : lib ? `${results.length} 個動作` : '載入中…'}</span>
        </summary>
        <div className="grid2" style={{ marginTop: 8 }}>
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
      </details>
      {scope === 'all' && <p className="note" style={{ marginTop: 0 }}>精選以外的動作是英文名稱，圖片需要連網，所以用清單顯示。</p>}

      {scope === 'curated' ? (
        // 精選動作的圖片都在本機，用大圖方便認器材和姿勢
        <div className="lib-grid">
          {shown.map((e) => {
            const open = openId === e.id
            const name = CURATED[e.id] ?? e.name
            return (
              <article key={e.id} className={`lib-tile${open ? ' open' : ''}`}>
                <button type="button" className="lib-tile-head" aria-expanded={open} onClick={() => setOpenId(open ? null : e.id)}>
                  {!open && <img src={localImage(e.id, 0)} alt="" loading="lazy" />}
                  <strong>{name}</strong>
                  <span className="lib-meta">
                    <MuscleTag muscle={muscleOf(e)} />
                    <span className="sub">{equipmentOf(e)}</span>
                  </span>
                </button>
                {open && (
                  <div className="lib-detail">
                    <ExercisePreview exercise={{ name, nameEn: e.name, media: e.id }} />
                    <p className="sub" style={{ marginTop: 8 }}>{[e.name, LEVEL_ZH[e.level]].filter(Boolean).join(' · ')}</p>
                    <LibInfo e={e} />
                  </div>
                )}
                {addButton(e, name)}
              </article>
            )
          })}
        </div>
      ) : (
        shown.length > 0 && (
          <section className="card lib-list">
            {shown.map((e) => {
              const open = openId === e.id
              const name = CURATED[e.id] ?? e.name
              return (
                <div key={e.id} className="lib-row">
                  <div className="row">
                    <button type="button" className="lib-head grow" aria-expanded={open} onClick={() => setOpenId(open ? null : e.id)}>
                      <Thumb media={e.id} name={name} />
                      <span className="grow">
                        <strong>{name}</strong>
                        <span className="lib-meta">
                          <MuscleTag muscle={muscleOf(e)} />
                          <span className="sub">{[equipmentOf(e), LEVEL_ZH[e.level]].filter(Boolean).join(' · ')}</span>
                        </span>
                      </span>
                    </button>
                    {addButton(e, name)}
                  </div>
                  {open && (
                    <div className="lib-detail">
                      <ExercisePreview exercise={{ name, nameEn: e.name, media: e.id }} />
                      <LibInfo e={e} />
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        )
      )}

      {results.length > limit && (
        <button className="btn block" style={{ marginBottom: 12 }} onClick={() => setLimit(limit + PAGE)}>
          顯示更多（還有 {results.length - limit} 個）
        </button>
      )}
    </>
  )
}
