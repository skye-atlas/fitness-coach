import { expect, test } from './fixtures'

test('五個主頁可觸控切換，頁面不橫向溢出，捲到底時導覽列不遮住內容', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: '主要導覽' })
  const main = page.getByRole('main')
  for (const name of ['飲食', '訓練', '體態', '設定', '首頁']) {
    await test.step(name, async () => {
      const tab = nav.getByRole('button', { name, exact: true })
      await expect(tab).toBeInViewport({ ratio: 1 })
      const target = await tab.boundingBox()
      expect(target?.width).toBeGreaterThanOrEqual(44)
      expect(target?.height).toBeGreaterThanOrEqual(44)
      await tab.tap()
      await expect(tab).toHaveAttribute('aria-current', 'page')
      await expect(main.getByRole('heading', { level: 1 })).toContainText(name === '首頁' ? '先記下今天的一餐' : name)

      await expect.poll(() => page.evaluate(() => {
        const root = document.documentElement
        return root.scrollWidth - root.clientWidth
      })).toBeLessThanOrEqual(0)
      await expect.poll(async () => {
        await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
        const bottom = await main.evaluate(el => el.getBoundingClientRect().bottom)
        const navTop = await nav.evaluate(el => el.getBoundingClientRect().top)
        return bottom - navTop
      }).toBeLessThanOrEqual(0)
    })
  }
})
