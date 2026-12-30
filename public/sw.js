// Service worker：讓 App 安裝到手機後可以離線開啟。
// 建置時 vite.config.ts 會把下面兩個佔位值換成實際的版本與檔案清單；開發模式不會註冊這支檔案。
const VERSION = '__VERSION__'
const PRECACHE = /*__PRECACHE__*/ []

const APP_CACHE = `app-${VERSION}`
// 動作示範圖：用到才快取，跨版本保留。換掉既有動作的圖片時（同一個網址、不同內容）要把編號加一，舊圖才會被清掉重抓
const MEDIA_CACHE = 'media-v2'
// 伺服器若回應 Vary: Origin，帶 crossorigin 的程式與樣式請求會比對不到預先快取的版本，所以一律忽略 Vary
const MATCH = { ignoreVary: true }
// 安裝設定的網址帶有版本參數，離線時比對要忽略它
const MATCH_ANY = { ignoreVary: true, ignoreSearch: true }
// App 所在的路徑（根目錄是 /，GitHub Pages 則是 /專案名/）；快取清單用相對路徑，會以這支檔案的位置為基準
const BASE = new URL('./', self.location).pathname

self.addEventListener('install', (event) => {
  event.waitUntil(
    // cache: reload 讓預先快取一律向伺服器拿最新的檔案，不使用瀏覽器 HTTP 快取裡可能過期的版本
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('app-') && k !== APP_CACHE) || (k.startsWith('media-') && k !== MEDIA_CACHE)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return // 外部資源（例如非精選動作的線上圖片）不處理

  // 開啟頁面：有網路時拿最新版，離線時用快取的 App
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('./index.html', MATCH)))
    return
  }

  // 安裝設定：有網路時一律拿最新的，離線才用快取（否則換了圖示或名稱，手機還是看到舊設定）
  if (url.pathname.endsWith('.webmanifest')) {
    event.respondWith(fetch(req, { cache: 'no-cache' }).catch(() => caches.match(req, MATCH_ANY)))
    return
  }

  // 動作示範圖與縮圖：先看快取，沒有才下載並存起來
  if (url.pathname.startsWith(BASE + 'exercises/') && /\.(jpg|webp)$/.test(url.pathname)) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        const hit = await cache.match(req, MATCH)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok && (res.headers.get('content-type') ?? '').startsWith('image/')) cache.put(req, res.clone())
        return res
      }),
    )
    return
  }

  // 其餘（程式、樣式、圖示、動作資料）：快取優先
  event.respondWith(caches.match(req, MATCH).then((hit) => hit ?? fetch(req)))
})
