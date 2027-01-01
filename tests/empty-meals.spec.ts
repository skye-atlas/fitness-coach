import type { Page } from '@playwright/test'
import { expect, navigate, test } from './fixtures'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function fillLunch(page: Page) {
  await button(page, '新增午餐').tap()
  await page.getByRole('tab', { name: '手動輸入', exact: true }).tap()
  await page.getByLabel('名稱', { exact: true }).fill('午間餐盒')
  await page.getByLabel(/熱量 kcal/).fill('680')
  await page.getByLabel('蛋白質 g').fill('25')
  await page.getByLabel('碳水 g').fill('100')
  await page.getByLabel('脂肪 g').fill('20')
}

test('沒有紀錄時直接從當前餐次開始，日誌與固定早餐都不需要額外標記', async ({ page }) => {
  const coach = page.getByRole('region', { name: '先記下今天的一餐' })
  await coach.getByRole('button', { name: /記錄一餐/ }).tap()
  await expect(page.getByRole('heading', { name: '新增午餐' })).toBeVisible()
  await button(page, '返回日誌').tap()
  await expect(page.locator('.meal-heading')).toHaveCount(4)
  await expect(page.locator('.dish-summary')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /未食用|沒吃|已記完|略過/ })).toHaveCount(0)
  await page.getByRole('button', { name: /使用固定早餐/ }).tap()
  await expect(page.locator('#breakfast-card')).not.toContainText(/略過|未食用/)
  await expect(page.locator('.goal-summary')).toContainText('0 / 1500')
})

test('只記午餐後，空白餐次不產生紀錄，也不會收到早餐或分餐提醒', async ({ page }) => {
  await navigate(page, '飲食')
  await fillLunch(page)
  await expect(page.locator('.meal-preview')).toContainText('今日剩餘 820 kcal')
  await expect(page.locator('.meal-preview')).not.toContainText('晚餐參考')
  await button(page, '加入午餐').tap()
  await expect(page.locator('.dish-summary')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /未食用|沒吃/ })).toHaveCount(0)
  await page.reload()
  const daily = page.getByRole('region', { name: '今日飲食' })
  await expect(daily.getByRole('listitem')).toHaveCount(1)
  await expect(daily).toContainText('午間餐盒')
  await expect(daily).not.toContainText(/早餐|晚餐|點心|未食用|待補/)
  await expect(button(page, '固定早餐')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('#coach-title')).toHaveText('今天想動一動嗎？')
  await expect(page.locator('.home-sticker-hero')).not.toContainText(/早餐|平均各|接下來是|記錄晚餐|kcal/)
  const other = page.getByRole('button', { name: /其他建議/ })
  if (await other.count()) {
    await other.tap()
    await expect(page.locator('#other-tips')).not.toContainText(/早餐|平均各|接下來是|記錄晚餐|kcal/)
  }
  await navigate(page, '飲食')
  await button(page, '標記今天已記完').tap()
  await expect(page.getByRole('region', { name: '今天的飲食回顧' })).toContainText('距目標 820 kcal')
  await navigate(page, '首頁')
  await expect(page.getByRole('region', { name: '今天的飲食已確認' })).toContainText('蛋白質還差 85 g')
  await expect(page.locator('#breakfast-card')).toHaveCount(0)
})

test('早餐留白時，小芽以餐點及食材名稱提示缺值，補填後只更新該食材', async ({ page }) => {
  await navigate(page, '飲食')
  await button(page, '新增午餐').tap()
  await page.getByLabel('AI 的回覆').fill(JSON.stringify({ dishes: [{
    name: '紅茶鮮奶凍',
    items: [
      { name: '無糖紅茶底', grams: 150, kcal: 0, protein: 0, carbs: 0, fat: 0 },
      { name: '自製鮮奶凍', grams: 100, kcal: 120, carbs: 10, fat: 6 },
    ],
  }] }))
  await button(page, '加入午餐（1 道）').tap()
  await expect(page.locator('.goal-summary')).toContainText('120 / 1500')
  await navigate(page, '首頁')
  const coach = page.getByRole('region', { name: '有餐點沒填完' })
  await expect(coach).toContainText('「紅茶鮮奶凍」的「自製鮮奶凍」')
  await coach.getByRole('button', { name: /去補填/ }).tap()
  await expect(page.getByLabel('名稱', { exact: true })).toHaveValue('自製鮮奶凍')
  await expect(page.getByLabel('蛋白質 g')).toBeFocused()
  await page.getByLabel('蛋白質 g').fill('6')
  await button(page, '儲存').tap()
  await expect(page.locator('.goal-summary')).toContainText('蛋白質 6 / 110 g')
  await expect(button(page, '取消早餐未食用')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /紅茶鮮奶凍/ })).not.toContainText('待補填')
})
