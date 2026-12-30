import { useEffect, useMemo, useState } from 'react'
import { CURATED, loadLibrary, muscleOf, searchText, thumbImage, zhName, type LibExercise } from './data/exerciseLib'
import { db, type Exercise, type WorkoutSession } from './db'

const LIB_LIMIT = 12

function Thumb({ media, name }: { media?: string; name: string }) {
  const [failed, setFailed] = useState(false)
  return media && !failed
    ? <img className="exp-thumb" src={thumbImage(media)} alt="" loading="lazy" onError={() => setFailed(true)} />
    : <span className="exp-thumb exp-thumb--none" aria-hidden="true">{name.slice(0, 1)}</span>
}

/**
 * 訓練時選動作：先搜尋，結果分成「我的動作」和「動作庫」兩段。
 * 手動選動作不該被「我的動作」限制住：選了還沒加入的動作，會自動加進我的動作再用在這次訓練。
 * （自動推薦仍然只從我的動作裡挑，那是另一回事。）
 */
export default function ExercisePicker(props: {
  exercises: Exercise[]
  sessions: WorkoutSession[]
  /** 這次訓練已經排了的動作，會標示出來 */
  usedIds?: number[]
  onPick: (exerciseId: number) => void
  onCancel?: () => void
}) {
  const { exercises, sessions, usedIds = [] } = props
  const [q, setQ] = useState('')
  const [lib, setLib] = useState<LibExercise[] | null>(null)
  const [libError, setLibError] = useState(false)
  const [busy, setBusy] = useState(false)

  // 動作庫資料約 1 MB，開始打字才載入
  const searching = q.trim() !== ''
  useEffect(() => {
    if (searching && !lib) loadLibrary().then(setLib, () => setLibError(true))
  }, [searching, lib])

  const lastDate = useMemo(() => {
    const out = new Map<number, string>()
    for (const s of sessions) {
      for (const set of s.sets) if (s.date > (out.get(set.exerciseId) ?? '')) out.set(set.exerciseId, s.date)
    }
    return out
  }, [sessions])

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (text: string) => words.every((w) => text.includes(w))
  // 我的動作：最近練過的排前面；肌群不在預設分類裡的也照樣列出
  const mine = exercises
    .filter((e) => !e.archived && hit(searchText(e.media, e.name, e.nameEn, e.muscle)))
    .sort((a, b) => (lastDate.get(b.id) ?? '').localeCompare(lastDate.get(a.id) ?? '') || a.name.localeCompare(b.name, 'zh-Hant'))
  const mineMedia = new Set(exercises.filter((e) => !e.archived && e.media).map((e) => e.media))
  const fromLib = searching && lib
    ? lib
        .filter((e) => !mineMedia.has(e.id) && hit(searchText(e.id, zhName(e.id), e.name)))
        .sort((a, b) => Number(!!CURATED[b.id]) - Number(!!CURATED[a.id]) || a.name.localeCompare(b.name))
    : []

  async function pickFromLib(e: LibExercise) {
    if (busy) return
    setBusy(true)
    try {
      const id = await db.transaction('rw', db.exercises, async () => {
        // 以前加入過又移除的：恢復原本那一筆，紀錄與備註接得回來
        const old = await db.exercises.filter((x) => x.media === e.id).first()
        if (old) {
          await db.exercises.update(old.id, { archived: false })
          return old.id
        }
        return db.exercises.add({ name: zhName(e.id) ?? e.name, nameEn: e.name, muscle: muscleOf(e), media: e.id, ...(e.timed ? { timed: true } : {}) })
      })
      props.onPick(id)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ex-picker">
      <div className="row">
        <input
          className="grow" type="search" autoFocus
          placeholder="搜尋動作，例如：臀推、row"
          aria-label="搜尋動作"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {props.onCancel && <button type="button" className="btn small" onClick={props.onCancel}>取消</button>}
      </div>

      <h4>我的動作{searching ? `（${mine.length}）` : ''}</h4>
      <ul className="exp-list">
        {mine.map((e) => (
          <li key={e.id}>
            <button type="button" className="exp-row" onClick={() => props.onPick(e.id)}>
              <Thumb media={e.media} name={e.name} />
              <span className="grow">
                <strong>{e.name}</strong>
                <span className="exp-sub">
                  {e.muscle}
                  {lastDate.get(e.id) && ` · 上次 ${lastDate.get(e.id)!.slice(5)}`}
                  {usedIds.includes(e.id) && ' · 這次已排'}
                </span>
              </span>
            </button>
          </li>
        ))}
        {!mine.length && <li className="exp-empty">{searching ? '我的動作裡沒有符合的。' : '還沒有加入任何動作，輸入名稱從動作庫找。'}</li>}
      </ul>

      {searching ? (
        <>
          <h4>動作庫{lib ? `（${fromLib.length}）` : ''}</h4>
          <ul className="exp-list">
            {fromLib.slice(0, LIB_LIMIT).map((e) => (
              <li key={e.id}>
                <button type="button" className="exp-row" disabled={busy} onClick={() => pickFromLib(e)}>
                  <Thumb media={e.images.length ? e.id : undefined} name={zhName(e.id) ?? e.name} />
                  <span className="grow">
                    <strong>{zhName(e.id) ?? e.name}</strong>
                    <span className="exp-sub">{muscleOf(e)} · {e.name}</span>
                  </span>
                  <span className="exp-add">＋ 加入</span>
                </button>
              </li>
            ))}
            {lib && fromLib.length > LIB_LIMIT && <li className="exp-empty">還有 {fromLib.length - LIB_LIMIT} 個，輸入更多字縮小範圍。</li>}
            {lib && !fromLib.length && <li className="exp-empty">動作庫裡沒有其他符合的動作。</li>}
            {!lib && <li className="exp-empty">{libError ? '動作庫載入失敗，請確認網路後再試。' : '載入動作庫中…'}</li>}
          </ul>
          <p className="exp-note">從動作庫選的動作會自動加入「我的動作」。</p>
        </>
      ) : (
        <p className="exp-note">沒看到想做的動作？直接輸入名稱，會連動作庫的 880 個動作一起找。</p>
      )}
    </div>
  )
}
