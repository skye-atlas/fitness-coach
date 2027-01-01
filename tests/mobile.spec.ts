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

test('首頁快捷鍵水平對齊，新增餐點在各手機寬度可直接貼上並展開營養比較', async ({ page }, info) => {
  const widths = info.project.name === 'compact' ? [320, 375] : [390, 430]
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 320 ? 650 : 800 })
    const actions = page.getByRole('region', { name: '快速記錄' }).getByRole('button')
    await expect(actions).toHaveText(['記錄餐點', '安排訓練', '記錄體態'])
    const targets = await actions.evaluateAll(buttons => buttons.map(b => {
      const r = b.getBoundingClientRect()
      return { top: r.top, height: r.height, width: r.width }
    }))
    expect(targets.every(t => t.top === targets[0].top && t.height === targets[0].height && t.width >= 44 && t.height >= 44)).toBe(true)
    await actions.first().tap()
    await expect(page.getByRole('button', { name: '從剪貼簿貼上 AI 回覆' })).toBeInViewport({ ratio: 1 })
    await page.getByLabel('AI 的回覆').fill(JSON.stringify({ dishes: [{ name: '測試餐點'.repeat(10), items: [
      { name: '測試原料', kcal: 190, protein: 8, carbs: 26, fat: 6 },
    ] }] }))
    const summary = page.getByText('查看完整營養比較')
    await summary.tap()
    await expect(page.getByRole('table', { name: '完整營養比較' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    await page.getByRole('button', { name: '捨棄草稿' }).tap()
    await page.getByRole('navigation').getByRole('button', { name: '首頁' }).tap()
  }
})
