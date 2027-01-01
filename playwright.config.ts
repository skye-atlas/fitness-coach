import { defineConfig } from '@playwright/test'

// Windows 短時間重跑大量離線測試時，上一輪的 TCP 連線可能還沒釋放。
const port = Number(process.env.PLAYWRIGHT_PORT ?? 4174)
const host = process.env.PLAYWRIGHT_HOST === '::1' ? '::1' : '127.0.0.1'
const baseURL = `http://${host === '::1' ? '[::1]' : host}:${port}`

export default defineConfig({
  testDir: './tests',
  forbidOnly: !!process.env.CI,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL,
    browserName: 'chromium',
    isMobile: true,
    hasTouch: true,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'mobile', use: { viewport: { width: 390, height: 844 } } },
    { name: 'compact', use: { viewport: { width: 360, height: 740 } } },
  ],
  webServer: {
    command: `npm run preview -- --host ${host} --port ${port}`,
    url: baseURL,
    reuseExistingServer: false,
  },
})
