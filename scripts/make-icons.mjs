// 從 public/icon.svg 產生手機主畫面用的 PNG 圖示：node scripts/make-icons.mjs
import fs from 'node:fs'
import sharp from 'sharp'

const svg = fs.readFileSync('public/icon.svg')
const bg = '#28583f' // 與圖示底色一致，供 iOS（不支援透明）與 maskable 留白使用

async function make(size, file, { pad = 0, flatten = false } = {}) {
  const inner = Math.round(size * (1 - pad * 2))
  let img = sharp(svg, { density: 384 }).resize(inner, inner)
  if (pad) {
    const m = Math.round((size - inner) / 2)
    img = img.extend({ top: m, bottom: size - inner - m, left: m, right: size - inner - m, background: bg })
  }
  if (flatten) img = img.flatten({ background: bg })
  await img.png().toFile(`public/${file}`)
  console.log(file, size)
}

await make(192, 'icon-192.png')
await make(512, 'icon-512.png')
// maskable：Android 會裁成圓形或圓角，內容縮到安全區內
await make(512, 'icon-maskable-512.png', { pad: 0.1, flatten: true })
await make(180, 'apple-touch-icon.png', { flatten: true })
