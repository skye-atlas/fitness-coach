import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { db, MUSCLES, type Exercise, type WorkoutSession, type WorkoutSet } from '../db'
import {
  CATEGORY_ZH, CURATED, EQUIPMENT_ZH, equipmentOf, LEVEL_ZH, loadLibrary, MUSCLE_ZH, muscleOf, NON_STRENGTH, searchText, SOURCE, thumbImage, zhName,
  type LibExercise,
} from '../data/exerciseLib'
import { ExercisePreview } from '../WorkoutPlayer'
import { LineChart } from '../components'
import { daysBetween, r1 } from '../nutrition'
import { changeTiming, e1rm, isTimed, sameUnit, setsText } from '../workout'
import { useBackClose } from '../back'

const PAGE = 40

/** 動作的進步趨勢：每次訓練取最重的一組和估計最大肌力（由重量與次數推算），至少兩次有重量的紀錄才畫 */
function Progress({ past, timed }: { past: { date: string; sets: WorkoutSet[] }[]; timed?: boolean }) {
  // 計時動作：看每次訓練撐最久的那一組
  if (timed) {
    const best = new Map<string, number>()
    for (const p of past) for (const s of p.sets) if (s.reps > 0) best.set(p.date, Math.max(best.get(p.date) ?? 0, s.reps))
    const pts = [...best].map(([date, sec]) => ({ date, sec })).sort((a, b) => a.date.localeCompare(b.date))
    if (pts.length < 2) return null
    const first = pts[0], last = pts[pts.length - 1]
    const line = pts.map((p) => ({ x: daysBetween(first.date, p.date), y: p.sec }))
    return (
      <>
        <h3>進步趨勢</h3>
        <LineChart xLabels={[first.date.slice(5), last.date.slice(5)]} series={[{ color: 'var(--accent)', points: line }, { color: 'var(--accent)', dots: true, points: line }]} />
        <p className="muted" style={{ marginTop: 8 }}>{pts.length} 次訓練：單組最久 {first.sec} → {last.sec} 秒</p>
      </>
    )
  }
  // past 是新到舊；同一天多筆合併成一點
  const byDate = new Map<string, { top: number; est: number }>()
  for (const p of past) {
    for (const s of p.sets) {
      if (!(s.weight > 0) || !(s.reps > 0)) continue
      const cur = byDate.get(p.date) ?? { top: 0, est: 0 }
      byDate.set(p.date, { top: Math.max(cur.top, s.weight), est: Math.max(cur.est, e1rm(s.weight, s.reps)) })
    }
  }
  const pts = [...byDate].map(([date, v]) => ({ date, ...v })).sort((a, b) => a.date.localeCompare(b.date))
  if (pts.length < 2) return null
  const first = pts[0], last = pts[pts.length - 1]
  const x = (d: string) => daysBetween(first.date, d)
  const est = pts.map((p) => ({ x: x(p.date), y: p.est }))
  const pct = Math.round((last.est / first.est - 1) * 100)
  return (
    <>
      <h3>進步趨勢</h3>
      <LineChart
        xLabels={[first.date.slice(5), last.date.slice(5)]}
        series={[
          { color: 'var(--accent)', points: est },
          { color: 'var(--accent)', dots: true, points: est },
          { color: 'var(--muted)', dots: true, points: pts.map((p) => ({ x: x(p.date), y: p.top })) },
        ]}
      />
      <div className="legend">
        <span><i style={{ background: 'var(--accent)' }} />估計最大肌力</span>
        <span><i style={{ background: 'var(--muted)' }} />當次最重的一組</span>
      </div>
      <p className="muted" style={{ marginTop: 8 }}>
        {pts.length} 次訓練：最重 {first.top} → {last.top} kg，估計最大肌力 {r1(first.est)} → {r1(last.est)} kg（{pct > 0 ? '+' : ''}{pct}%）
      </p>
      <p className="note">估計最大肌力由重量和次數推算，同樣重量多做幾下也會上升。只用來看這個動作自己的走向。</p>
    </>
  )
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
function MuscleChips({ value, onChange, lead }: { value: string; onChange: (m: string) => void; lead?: ReactNode }) {
  return (
    <div className="chips" role="group" aria-label="篩選">
      {lead}
      {['', ...MUSCLES].map((m) => (
        <button
          key={m}
          type="button"
          className="chip"
          aria-pressed={value === m}
          style={value === m && m ? { background: MUSCLE_COLOR[m] } : undefined}
          onClick={() => onChange(m)}
        >
          {m || '全部肌群'}
        </button>
      ))}
    </div>
  )
}

/** 動作縮圖：全部動作共用同一種呈現；沒有圖或載入失敗時，用肌群色塊加名稱第一個字 */
function Thumb({ media, name, muscle, className }: { media?: string; name: string; muscle: string; className: string }) {
  const [failed, setFailed] = useState(false)
  return media && !failed ? (
    <img className={className} src={thumbImage(media)} alt="" loading="lazy" onError={() => setFailed(true)} />
  ) : (
    <span className={`${className} lib-thumb--none`} style={{ background: MUSCLE_COLOR[muscle] }} aria-hidden="true">{name.slice(0, 1)}</span>
  )
}

function LibInfo({ e }: { e: LibExercise }) {
  return (
    <>
      <p className="muted" style={{ marginTop: 10 }}>
        主要肌群：{e.primaryMuscles.map((m) => MUSCLE_ZH[m] ?? m).join('、')}
        {e.secondaryMuscles.length > 0 && ` · 次要肌群：${[...new Set(e.secondaryMuscles.map((m) => MUSCLE_ZH[m] ?? m))].join('、')}`}
        {` · ${[equipmentOf(e), LEVEL_ZH[e.level], e.mechanic && (e.mechanic === 'compound' ? '複合動作' : '孤立動作'), CATEGORY_ZH[e.category] ?? e.category].filter(Boolean).join(' · ')}`}
      </p>
      {NON_STRENGTH.has(e.id) && <p className="note">這是{CATEGORY_ZH[e.category]}類動作，不會被排進重訓的推薦課表。</p>}
      {e.instructions.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary>{e.credit || e.imageNote ? '操作說明（英文）' : '操作說明（原始英文）'}</summary>
          <ol className="lib-steps" lang="en" style={{ marginTop: 8 }}>
            {e.instructions.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </details>
      )}
      {e.imageNote && <p className="note">{e.imageNote}</p>}
      {e.credit?.permission && (
        <p className="note">
          示範照片來自 <a href={e.credit.url} target="_blank" rel="noreferrer">{e.credit.source}</a>，著作權屬原權利人，經授權使用（已裁切）。
        </p>
      )}
      {e.credit && !e.credit.permission && (
        <p className="note">
          示範圖片擷取自 <a href={e.credit.url} target="_blank" rel="noreferrer">{e.credit.source}</a> 的影片，作者 {e.credit.author}，
          <a href={e.credit.licenseUrl} target="_blank" rel="noreferrer">{e.credit.license}</a>（已裁切）。
        </p>
      )}
    </>
  )
}

/** 從畫面下方滑出的面板：看完關掉就回到原本的清單位置 */
function Sheet({ title, sub, onClose, children, footer }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useBackClose(true, onClose)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    // 面板開著時鎖住背景，避免捲到後面的清單
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div className="grow">
            <h2>{title}</h2>
            {sub && <div className="lib-meta">{sub}</div>}
          </div>
          <button type="button" className="btn small" onClick={onClose}>關閉</button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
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
    .filter((e) => { const hay = searchText(e.media, e.name, e.nameEn); return words.every((w) => hay.includes(w)) })
    // 最近練過的排前面，沒練過的依名稱
    .sort((a, b) => lastDate(b).localeCompare(lastDate(a)) || a.name.localeCompare(b.name, 'zh-Hant'))
  const removed = exercises.filter((e) => e.archived)
  const opened = exercises.find((e) => e.id === openId && !e.archived)
  const openedPast = opened ? (history.get(opened.id) ?? []) : []
  const openedInfo = opened?.media ? lib?.find((x) => x.id === opened.media) : undefined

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
          const past = history.get(e.id) ?? []
          return (
            <div key={e.id} className="lib-row">
              <button type="button" className="lib-head" aria-haspopup="dialog" onClick={() => setOpenId(e.id)}>
                <Thumb className="lib-thumb" media={e.media} name={e.name} muscle={e.muscle} />
                <span className="grow">
                  <strong>{e.name}</strong>
                  {e.nameEn && e.nameEn !== e.name && <span className="lib-en" lang="en">{e.nameEn}</span>}
                  <span className="lib-meta">
                    <MuscleTag muscle={e.muscle} />
                    {e.noAuto && <span className="sub">不自動排入</span>}
                  </span>
                  <span className={past.length ? 'lib-last' : 'sub'}>
                    {past.length ? `${past[0].date.slice(5)}　${setsText(past[0].sets, e.timed)}` : '尚未訓練'}
                  </span>
                </span>
                <span className="lib-chevron" aria-hidden="true">›</span>
              </button>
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

      {opened && (
        <Sheet
          title={opened.name}
          sub={<><MuscleTag muscle={opened.muscle} />{opened.nameEn && <span className="sub" lang="en">{opened.nameEn}</span>}</>}
          onClose={() => setOpenId(null)}
        >
          <ExercisePreview exercise={opened} />
          <label className="field" style={{ marginTop: 12 }}>
            備註（訓練模式做到這個動作時會顯示）
            <input
              key={opened.id}
              defaultValue={opened.cue ?? ''}
              placeholder="例：座椅第 3 格、用寬握把"
              onBlur={(ev) => db.exercises.update(opened.id, { cue: ev.target.value.trim() || undefined })}
            />
          </label>

          <h3>最近紀錄</h3>
          {openedPast.length ? (
            <ul className="list">
              {openedPast.slice(0, 3).map((p, i) => (
                <li key={i}>
                  <span className="num muted" style={{ flex: 'none' }}>{p.date.slice(5)}</span>
                  <span className="grow">{setsText(p.sets, opened.timed)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">還沒有訓練紀錄。</p>
          )}

          <Progress past={openedPast.map(p => ({ ...p, sets: p.sets.filter(s => sameUnit(s, opened)) }))} timed={isTimed(opened)} />

          {openedInfo && <LibInfo e={openedInfo} />}

          <label className="row" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={isTimed(opened)} onChange={(ev) => changeTiming(opened, ev.target.checked)} />
            <span>計時動作（每組記秒數，不記重量）</span>
          </label>
          <label className="row" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={!!opened.noAuto} onChange={(ev) => db.exercises.update(opened.id, { noAuto: ev.target.checked || undefined })} />
            <span>不自動排入課表（仍可手動選用）</span>
          </label>
          <button type="button" className="btn small" style={{ marginTop: 12 }} onClick={() => setArchived(opened, true)}>
            從我的動作移除
          </button>
        </Sheet>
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
  // 精選是完整動作庫裡的一部分，當成篩選條件而不是另一個動作庫
  const [curatedOnly, setCuratedOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)

  const added = useMemo(() => new Set(exercises.filter((e) => e.media && !e.archived).map((e) => e.media)), [exercises])
  const curatedCount = useMemo(() => lib?.filter((e) => CURATED[e.id]).length ?? Object.keys(CURATED).length, [lib])
  const nameOf = (e: LibExercise) => zhName(e.id) ?? e.name

  const results = useMemo(() => {
    if (!lib) return []
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return lib
      .filter((e) => {
        if (curatedOnly && !CURATED[e.id]) return false
        if (category && e.category !== category) return false
        if (muscle && muscleOf(e) !== muscle) return false
        if (equipment && (e.equipment ?? '') !== equipment) return false
        // 中文名稱、英文原名、別名與同義詞都能搜尋
        const hay = searchText(e.id, zhName(e.id), e.name)
        return words.every((w) => hay.includes(w))
      })
      // 精選動作排前面，其餘依英文名稱
      .sort((a, b) => Number(!!CURATED[b.id]) - Number(!!CURATED[a.id]) || a.name.localeCompare(b.name))
  }, [lib, q, muscle, equipment, category, curatedOnly])

  useEffect(() => setLimit(PAGE), [q, muscle, equipment, category, curatedOnly])

  async function add(e: LibExercise) {
    const name = nameOf(e)
    setSavingId(e.id)
    try {
      await db.transaction('rw', db.exercises, async () => {
        const matches = db.exercises.filter((item) => item.media === e.id)
        // 以前加入過又移除的動作：恢復原本那一筆，紀錄與備註都接得回來
        if (await matches.first()) await matches.modify({ archived: false })
        else await db.exercises.add({ name, nameEn: e.name, muscle: muscleOf(e), media: e.id, ...(e.timed ? { timed: true } : {}) })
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
  const opened = openId ? lib?.find((e) => e.id === openId) : undefined
  const addButton = (e: LibExercise, block = false) =>
    added.has(e.id) ? (
      <span className="lib-added">✓ 已加入</span>
    ) : (
      <button type="button" className={`btn ${block ? 'primary block' : 'small lib-add'}`} disabled={savingId !== null} aria-label={`把${nameOf(e)}加入我的動作`} onClick={() => add(e)}>
        ＋ 加入{block && '我的動作'}
      </button>
    )

  return (
    <>
      <div role="status" className="lib-status">{feedback}</div>
      <input
        type="search"
        placeholder="搜尋中文或英文名稱，例如：臀推、row"
        aria-label="搜尋動作"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <MuscleChips
        value={muscle}
        onChange={setMuscle}
        lead={
          <button type="button" className="chip" aria-pressed={curatedOnly} onClick={() => setCuratedOnly((v) => !v)}>
            ★ 精選 {curatedCount}
          </button>
        }
      />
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

      <div className="lib-grid">
        {shown.map((e) => (
          <article key={e.id} className="lib-tile">
            <button type="button" className="lib-tile-head" aria-haspopup="dialog" onClick={() => setOpenId(e.id)}>
              <Thumb className="lib-tile-img" media={e.images.length ? e.id : undefined} name={nameOf(e)} muscle={muscleOf(e)} />
              <strong>{CURATED[e.id] && <span className="lib-star" title="精選動作" aria-label="精選動作">★ </span>}{nameOf(e)}</strong>
              {zhName(e.id) && <span className="lib-en" lang="en">{e.name}</span>}
              <span className="lib-meta">
                <MuscleTag muscle={muscleOf(e)} />
                <span className="sub">{equipmentOf(e)}</span>
              </span>
            </button>
            {addButton(e)}
          </article>
        ))}
      </div>

      {results.length > limit && (
        <button className="btn block" style={{ marginBottom: 12 }} onClick={() => setLimit(limit + PAGE)}>
          顯示更多（還有 {results.length - limit} 個）
        </button>
      )}

      {opened && (
        <Sheet
          title={nameOf(opened)}
          sub={<><MuscleTag muscle={muscleOf(opened)} /><span className="sub" lang="en">{opened.name}</span></>}
          onClose={() => setOpenId(null)}
          footer={addButton(opened, true)}
        >
          <ExercisePreview exercise={{ name: nameOf(opened), nameEn: opened.name, media: opened.id }} />
          <LibInfo e={opened} />
          {!CURATED[opened.id] && !opened.credit && !opened.imageNote && <p className="note">中文名稱依英文原名翻譯，未逐一校對；大圖需要連上網路才會顯示。</p>}
        </Sheet>
      )}
    </>
  )
}
