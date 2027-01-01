import { expect, test as base, type Page } from '@playwright/test'

// 每個案例有獨立的瀏覽器環境。只固定日期，保留真實的計時器與動畫。
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: Error[] = []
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
