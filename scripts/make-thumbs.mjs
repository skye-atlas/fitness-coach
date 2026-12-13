// 由來源圖庫的起始姿勢照片（0.jpg）產生動作庫用的小縮圖：node scripts/make-thumbs.mjs <來源 exercises 資料夾>
//
// 來源是 public/exercises/SOURCE.md 記載的固定版本。縮圖寬 320px、WebP，
// 讓探索頁能替全部動作顯示圖片；完整的起始／結束示範圖仍只下載精選動作，其餘在用到時連網載入。
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const src = process.argv[2]
if (!src || !fs.existsSync(src)) throw new Error('請指定來源 exercises 資料夾')
const out = 'public/exercises/thumbs'
fs.mkdirSync(out, { recursive: true })

const list = JSON.parse(fs.readFileSync('public/exercises/exercises.json', 'utf8'))
let total = 0
const missing = []
for (const e of list) {
  const file = path.join(src, e.images[0] ?? `${e.id}/0.jpg`)
  if (!fs.existsSync(file)) { missing.push(e.id); continue }
  // 4:3 置中裁切，和探索頁的圖片格比例一致
  const buf = await sharp(file).resize(320, 240, { fit: 'cover' }).webp({ quality: 62 }).toBuffer()
  fs.writeFileSync(path.join(out, `${e.id}.webp`), buf)
  total += buf.length
}
console.log(`產生 ${list.length - missing.length} 張，共 ${(total / 1048576).toFixed(1)} MB，平均 ${(total / (list.length - missing.length) / 1024).toFixed(1)} KB`)
if (missing.length) console.log('找不到來源圖片：', missing.join(', '))
