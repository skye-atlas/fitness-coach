import { readdirSync } from 'node:fs'
import { expect, test as base, type Page } from '@playwright/test'

// Windows 連續重跑測試可能耗盡本機 TCP 連接埠。選用此模式時，靜態資源直接取自同一份建置。
// Service Worker 與完整離線測試一律保留真實網路流程。
const files = process.env.PLAYWRIGHT_LOCAL_ASSETS === '1'
  ? new Set(readdirSync('dist', { recursive: true, encoding: 'utf8' }).map(file => '/' + file.replaceAll('\\', '/')))
  : null

// 每個案例有獨立的瀏覽器環境。只固定日期，保留真實的計時器與動畫。
export const test = base.extend({
  page: async ({ page, baseURL }, use, info) => {
    const errors: Error[] = []
    if (files && !info.tags.includes('@offline')) {
      const asset = (url: URL) => url.pathname === '/' ? '/index.html' : url.pathname
      await page.context().route(url => url.origin === baseURL && files.has(asset(url))
        && url.pathname !== '/sw.js', route =>
        route.fulfill({ path: 'dist' + asset(new URL(route.request().url())) }))
    }
    page.on('pageerror', error => errors.push(error))
    await page.clock.setFixedTime(new Date('2026-03-02T12:00:00+08:00'))
    await page.goto('/')
    await expect(page.getByRole('button', { name: /我吃了，記錄早餐/ })).toBeEnabled()
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('我看一下今天的紀錄')
    await use(page)
    expect(errors, '網頁有未處理的錯誤').toEqual([])
  },
})

export { expect }

export async function navigate(page: Page, name: '首頁' | '飲食' | '訓練' | '體態' | '設定') {
  const tab = page.getByRole('navigation', { name: '主要導覽' }).getByRole('button', { name, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-current', 'page')
}
