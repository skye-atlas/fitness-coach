export default function DraftNotice({ dirty, failed, clear }: { dirty: boolean; failed: boolean; clear: () => void }) {
  if (!dirty) return null
  return <div className="row between draft-notice">
    <span className="sub" role="status">{failed ? '無法暫存，離開前請先儲存。' : '草稿已暫存在此分頁。'}</span>
    <button className="btn small" type="button" onClick={clear}>捨棄草稿</button>
  </div>
}
