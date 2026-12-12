// 從 public/icon.svg 產生手機主畫面用的 PNG 圖示：npm run icons
//
// icon.svg 本身是「圓角方塊＋角色」，直接拿來當手機圖示會有兩個問題：
//  - iOS 與 Android 都會自己把圖示裁成圓角或圓形，圖上若已有圓角，四個角會露出不同顏色的底。
//  - Android 的 maskable 圖示外圈約 10% 可能被裁掉，角色必須縮在中央的安全區內。
// 所以這裡把底色鋪滿整張圖，再依用途調整角色大小。
import fs from 'node:fs'
import sharp from 'sharp'

const src = fs.readFileSync('public/icon.svg', 'utf8')
const rect = src.match(/<rect[^>]*\/>/)
if (!rect) throw new Error('icon.svg 找不到底色方塊')
const bg = rect[0].match(/fill="([^"]+)"/)?.[1] ?? '#202923'
const art = src.replace(/<svg[^>]*>/, '').replace('</svg>', '').replace(rect[0], '')

/** 底色滿版；scale 是角色相對於原圖的大小，以中心縮放 */
function fullBleed(scale) {
  const t = (64 * (1 - scale)) / 2
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/>` +
      `<g transform="translate(${t} ${t}) scale(${scale})">${art}</g></svg>`,
  )
}

async function make(svg, size, file) {
  await sharp(svg, { density: 600 }).resize(size, size).png().toFile(`public/${file}`)
  console.log(file, size)
}

// 一般圖示（電腦安裝、瀏覽器分頁）：保留原本的圓角方塊
await make(Buffer.from(src), 192, 'icon-192.png')
await make(Buffer.from(src), 512, 'icon-512.png')
// Android 主畫面：滿版底色，角色縮進安全區
await make(fullBleed(0.86), 512, 'icon-maskable-512.png')
await make(fullBleed(0.86), 192, 'icon-maskable-192.png')
// iPhone 主畫面：滿版底色（系統會自己裁圓角），角色放大一點比較醒目
await make(fullBleed(1.12), 180, 'apple-touch-icon.png')
