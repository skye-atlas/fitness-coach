// 用小芽貼圖（public/sprout-sticker.svg）產生 App 圖示：npm run icons
//
// 手機會自己把圖示裁成圓角（iOS）或圓形（Android），所以底色要鋪滿整張圖，
// 角色則依用途縮放：Android 的 maskable 圖示外圈約 10% 可能被裁掉，角色必須留在中央安全區內。
import fs from 'node:fs'
import sharp from 'sharp'

const BG = '#d4f54a' // 首頁小芽卡片的萊姆綠
const OUTLINE = '#243329' // 貼圖的描邊色

const sticker = fs.readFileSync('public/sprout-sticker.svg', 'utf8')
const [, , , vbW, vbH] = sticker.match(/viewBox="(\S+) (\S+) (\S+) (\S+)"/).map(Number)
const inner = sticker
  .replace(/<svg[^>]*>/, '')
  .replace('</svg>', '')
  .replace(/<title[^>]*>[^<]*<\/title>/, '')

/**
 * @param height 角色高度占整張圖的比例
 * @param radius 底色方塊的圓角比例；0 表示滿版直角（交給手機去裁）
 * @param border 是否畫深色外框（只用在自帶圓角的版本）
 */
function icon({ height, radius = 0, border = false, dy = 0 }) {
  const S = 512
  const h = S * height
  const w = (h * vbW) / vbH
  const x = (S - w) / 2
  const y = (S - h) / 2 + S * dy
  const r = S * radius
  const pad = border ? 8 : 0
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}">` +
      `<rect x="${pad}" y="${pad}" width="${S - pad * 2}" height="${S - pad * 2}" rx="${r}" fill="${BG}"` +
      (border ? ` stroke="${OUTLINE}" stroke-width="16"` : '') +
      `/>` +
      `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${vbW} ${vbH}">${inner}</svg>` +
      `</svg>`,
  )
}

async function png(svg, size, file) {
  await sharp(svg, { density: 300 }).resize(size, size).png().toFile(`public/${file}`)
  console.log(file, size)
}

// 瀏覽器分頁與電腦安裝：自帶圓角與外框
const rounded = icon({ height: 0.8, radius: 0.22, border: true, dy: 0.01 })
fs.writeFileSync('public/icon.svg', rounded)
await png(rounded, 192, 'icon-192.png')
await png(rounded, 512, 'icon-512.png')
// Android 主畫面：滿版底色，角色縮進安全區
const maskable = icon({ height: 0.66, dy: 0.01 })
await png(maskable, 192, 'icon-maskable-192.png')
await png(maskable, 512, 'icon-maskable-512.png')
// iPhone 主畫面：滿版底色（系統會裁圓角），角色放大
await png(icon({ height: 0.86, dy: 0.01 }), 180, 'apple-touch-icon.png')
