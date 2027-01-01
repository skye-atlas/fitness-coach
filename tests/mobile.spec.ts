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

test('首頁貼紙快捷卡在各手機寬度可點選，新增餐點可直接貼上並展開營養比較', async ({ page }, info) => {
  const widths = info.project.name === 'compact' ? [320, 375] : [390, 430]
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 320 ? 650 : 800 })
    const actions = page.getByRole('region', { name: '快速記錄' }).getByRole('button')
    await expect(page.getByText('小芽的健康俱樂部')).toBeVisible()
    await expect(actions).toHaveText(['飲食新增一餐', '訓練記錄組數', '體態觀察趨勢'])
    const targets = await actions.evaluateAll(buttons => buttons.map(b => {
      const r = b.getBoundingClientRect()
      return { left: r.left, right: r.right, height: r.height, width: r.width, tilt: new DOMMatrix(getComputedStyle(b).transform).b }
    }))
    expect(targets.map(t => Math.sign(t.tilt))).toEqual([-1, 0, 1])
    expect(targets.every(t => t.left >= 0 && t.right <= width && t.width >= 44 && t.height >= 44)).toBe(true)
    await actions.first().tap()
    await expect(page.getByRole('button', { name: '從剪貼簿貼上 AI 回覆' })).toBeInViewport({ ratio: 1 })
    const reply = page.getByLabel('AI 的回覆')
    const layout = await page.evaluate(() => {
      const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      return {
        field: bounds('.ai-paste').height,
        space: bounds('.tabs').top - bounds('.add-meal-card').bottom,
      }
    })
    expect(layout.field).toBeGreaterThan(120)
    expect(layout.space).toBeGreaterThanOrEqual(0)
    expect(layout.space).toBeLessThan(80)
    await reply.tap()
    await expect(reply).toBeFocused()
    await reply.fill(JSON.stringify({ dishes: [{ name: '測試餐點'.repeat(10), items: [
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

test('新增餐點在短視窗可直接輸入，展開使用說明後仍能切換記錄方式', async ({ page }) => {
  await page.getByRole('button', { name: /飲食.*新增一餐/ }).tap()
  const reply = page.getByLabel('AI 的回覆')
  await reply.tap()
  await page.setViewportSize({ width: 360, height: 360 })
  await expect(reply).toBeFocused()
  expect(await reply.evaluate(el => el.getBoundingClientRect().bottom <=
    document.querySelector('.tabs')!.getBoundingClientRect().top)).toBe(true)
  await page.getByText('使用說明與提示詞', { exact: true }).tap()
  await expect(page.getByLabel('提示詞內容')).toBeVisible()
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
  await page.getByRole('button', { name: '手動輸入' }).tap()
  await expect(page.getByLabel('名稱', { exact: true })).toBeEditable()
})

test('早餐提示顯示動態頁碼，點頁碼及小芽都能切換對應的操作', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-02T08:00:00+08:00'))
  await page.reload()
  const hero = page.locator('.home-sticker-hero')
  const next = hero.getByRole('button', { name: /下一則/ })
  await expect(page.getByText('1月2日 星期六')).toBeVisible()
  await expect(hero.getByRole('heading')).toHaveText('早餐吃了嗎？')
  await expect(next).toHaveText('1 / 4 ›')
  await next.tap()
  await expect(next).toHaveText('2 / 4 ›')
  await expect(hero).toContainText('固定早餐只包含飲品')
  await hero.getByRole('button', { name: '點小芽，聽下一個提示' }).tap()
  await expect(next).toHaveText('3 / 4 ›')
  await expect(hero.getByRole('button', { name: /排今天的課表/ })).toBeVisible()
  await next.tap()
  await next.tap()
  await expect(next).toHaveText('1 / 4 ›')
  await hero.getByRole('button', { name: /記錄早餐/ }).tap()
  await expect(page.getByRole('button', { name: '記錄早餐飲品' })).toBeInViewport()
})
