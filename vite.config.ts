import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * 建置完成後，把 dist 裡的檔案清單寫進 sw.js，讓 App 第一次開啟後就能離線使用。
 * 動作示範圖與縮圖（共約 17 MB）不預先快取，由 service worker 在用到時才存。
 */
function swPrecache(): Plugin {
  return {
    name: 'sw-precache',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve('dist')
      const swPath = path.join(dist, 'sw.js')
      if (!fs.existsSync(swPath)) return
      const files: string[] = []
      const walk = (dir: string) => {
        for (const name of fs.readdirSync(dir)) {
          const full = path.join(dir, name)
          if (fs.statSync(full).isDirectory()) walk(full)
          else files.push('./' + path.relative(dist, full).split(path.sep).join('/'))
        }
      }
      walk(dist)
      const list = files
        .filter((f) => f !== './sw.js' && !f.endsWith('.md') && !(f.startsWith('./exercises/') && /\.(jpg|webp)$/.test(f)))
        .sort()
      const hash = createHash('sha256')
      for (const f of list) hash.update(f).update(fs.readFileSync(path.join(dist, f)))
      const sw = fs
        .readFileSync(swPath, 'utf8')
        .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace('/*__PRECACHE__*/ []', JSON.stringify(list))
      fs.writeFileSync(swPath, sw)
    },
  }
}

export default defineConfig({
  // 相對路徑：同一份建置可以放在網址根目錄，也可以放在子路徑（GitHub Pages 的 /專案名/）
  base: './',
  plugins: [react(), swPrecache(), {
    name: 'windows-local-preview',
    configurePreviewServer(server) {
      // Windows 的本機預覽有時只送出部分壓縮串流。正式站仍由主機處理傳輸。
      if (process.platform !== 'win32') return
      server.middlewares.use((req, res, next) => {
        req.headers['accept-encoding'] = 'identity'
        res.setHeader('Connection', 'close')
        next()
      })
    },
  }],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
})
