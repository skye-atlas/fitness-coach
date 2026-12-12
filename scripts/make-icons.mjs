// 用小芽貼圖（public/sprout-sticker.svg）的頭部產生 App 圖示：npm run icons
//
// 手機會自己把圖示裁成圓角（iOS）或圓形（Android），所以底色要鋪滿整張圖，
// 角色則依用途縮放：Android 的 maskable 圖示外圈約 10% 可能被裁掉，角色必須留在中央安全區內。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import sharp from 'sharp'

const BG = '#d4f54a' // 首頁小芽卡片的萊姆綠
const OUTLINE = '#243329' // 貼圖的描邊色

const sticker = fs.readFileSync('public/sprout-sticker.svg', 'utf8')
// 圖示只用頭部：拿掉身體、手、腳這五段路徑（以路徑起點辨識），再把畫面裁到頭的範圍
const BODY_PATHS = ['M102 242', 'M107 260', 'M215 251', 'M125 309', 'M111 330']
let removed = 0
const inner = sticker
  .replace(/<svg[^>]*>/, '')
  .replace('</svg>', '')
  .replace(/<title[^>]*>[^<]*<\/title>/, '')
  .replace(/<path d="([^"]*)"[^>]*\/>/g, (m, d) => (BODY_PATHS.some((p) => d.startsWith(p)) ? (removed++, '') : m))
if (removed !== BODY_PATHS.length) throw new Error('貼圖內容變了，找不到要移除的身體路徑')
// 頭部（含葉子與兩顆星星）在貼圖座標中的方形範圍
const [vbX, vbY, vbW, vbH] = [30, 6, 260, 260]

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
      `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">${inner}</svg>` +
      `</svg>`,
  )
}

// 瀏覽器分頁與電腦安裝：自帶圓角與外框
const rounded = icon({ height: 0.8, radius: 0.22, border: true })
// Android 主畫面：滿版底色，角色縮進安全區
const maskable = icon({ height: 0.64 })
// iPhone 主畫面：滿版底色（系統會裁圓角），角色放大
const apple = icon({ height: 0.86 })

// 檔名帶上內容雜湊。手機與離線快取都是依網址記住圖示的，檔名不變就算內容換了也會繼續顯示舊圖；
// 圖示一改檔名就跟著變，重新加入主畫面時才一定拿到新的。
const tag = createHash('sha256').update(rounded).update(maskable).update(apple).digest('hex').slice(0, 8)
for (const f of fs.readdirSync('public')) {
  if (/^(icon-(maskable-)?\d+|apple-touch-icon)[\w.-]*\.png$/.test(f)) fs.unlinkSync('public/' + f)
}

async function png(svg, size, name) {
  const file = `${name}-${tag}.png`
  await sharp(svg, { density: 300 }).resize(size, size).png().toFile('public/' + file)
  console.log(file)
  return file
}

fs.writeFileSync('public/icon.svg', rounded)
const any192 = await png(rounded, 192, 'icon-192')
const any512 = await png(rounded, 512, 'icon-512')
const mask192 = await png(maskable, 192, 'icon-maskable-192')
const mask512 = await png(maskable, 512, 'icon-maskable-512')
const appleFile = await png(apple, 180, 'apple-touch-icon')

// 把新檔名寫回安裝設定與首頁
const manifestPath = 'public/manifest.webmanifest'
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
manifest.icons = [
  { src: any192, sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: any512, sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: mask192, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
  { src: mask512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
]
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

const html = fs.readFileSync('index.html', 'utf8')
const next = html
  .replace(/(<link rel="apple-touch-icon" href=")[^"]*(")/, `$1/${appleFile}$2`)
  .replace(/(<link rel="manifest" href=")[^"]*(")/, `$1/manifest.webmanifest?v=${tag}$2`)
  .replace(/(<link rel="icon" href=")[^"]*(")/, `$1/icon.svg?v=${tag}$2`)
if (next === html && !html.includes(appleFile)) throw new Error('index.html 找不到圖示連結')
fs.writeFileSync('index.html', next)
