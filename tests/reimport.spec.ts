import type { Page } from '@playwright/test'
import { test, expect, navigate } from './fixtures'

const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const row = (p: Page, name: string) => p.locator('.dish-summary').filter({ hasText: name })
const reply = (p: Page) => p.getByLabel('AI 的回覆')
const data = (name: string, kcal: number, grams = 100) => ({
  name, items: [{ name: name + '原料', kcal, grams, protein: 10, carbs: 20, fat: 5 }],
})
async function add(page: Page, ...dishes: ReturnType<typeof data>[]) {
  await btn(page, '新增午餐').tap()
  await reply(page).fill(JSON.stringify({ dishes }))
  await btn(page, '加入午餐（' + dishes.length + ' 道）').tap()
  await expect(row(page, dishes[0].name)).toBeVisible()
}
async function more(page: Page, name: string) {
  await row(page, name).tap()
  await btn(page, '更多操作 ' + name).tap()
}

test('同一餐兩批 AI 匯入可指定取代一批，預覽扣除舊量且取消、重開草稿不寫入', async ({ page }) => {
  await navigate(page, '飲食')
  await add(page, data('燉飯', 400), data('烤蔬菜', 120))
  await add(page, data('果凍', 80))
  await btn(page, '標記今天已記完').tap()
  await expect(btn(page, '✓ 今天已記完')).toBeVisible()
  await more(page, '燉飯')
  await btn(page, '重新匯入本批（2 道）').tap()
  await expect(page.locator('.ai-replace')).toContainText('燉飯、烤蔬菜')
  await reply(page).fill(JSON.stringify({ dishes: [data('燉飯套餐', 460)] }))
  const preview = page.getByRole('region', { name: '取代這份餐點後' })
  await preview.getByText('查看完整營養比較', { exact: true }).tap()
  await expect(preview.getByRole('row').filter({ hasText: '熱量' }).getByRole('cell')).toHaveText(['600', '460', '540'])
  await btn(page, '返回日誌').tap()
  await expect(page.locator('.goal-summary')).toContainText('600 / 1500')
  await expect(btn(page, '✓ 今天已記完')).toBeVisible()
  await more(page, '燉飯')
  await btn(page, '重新匯入本批（2 道）').tap()
  await expect(preview).toContainText('今日剩餘 960 kcal')
  await btn(page, '確認取代').tap()
  await expect(page.locator('.dish-summary')).toHaveCount(2)
  await expect(row(page, '果凍')).toContainText('80 kcal')
  await expect(row(page, '燉飯套餐')).toContainText('460 kcal')
  await expect(btn(page, '標記今天已記完')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: '今日飲食' })).toContainText('燉飯套餐')
  await expect(page.getByRole('region', { name: '今日營養' })).toContainText('今日剩餘 960 kcal')
})

test('單道取代中途寫入失敗會回復原餐點與確認，重試只更新選定料理', async ({ page }) => {
  await navigate(page, '飲食')
  await add(page, data('紙包魚', 300), data('蒸蛋', 100))
  await btn(page, '標記今天已記完').tap()
  await expect(btn(page, '✓ 今天已記完')).toBeVisible()
  await more(page, '紙包魚')
  await btn(page, '重新匯入這道').tap()
  await reply(page).fill(JSON.stringify({ dishes: [data('烤魚', 260)] }))
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'mealLogs') {
        IDBObjectStore.prototype.add = original
        throw new DOMException('模擬空間不足', 'QuotaExceededError')
      }
      return original.apply(this, args)
    }
  })
  await btn(page, '確認取代').tap()
  await expect(page.getByRole('alert')).toContainText('記錄失敗')
  await btn(page, '返回日誌').tap()
  await expect(row(page, '紙包魚')).toContainText('300 kcal')
  await expect(btn(page, '✓ 今天已記完')).toBeVisible()
  await more(page, '紙包魚')
  await btn(page, '重新匯入這道').tap()
  await btn(page, '確認取代').tap()
  await expect(page.locator('.goal-summary')).toContainText('360 / 1500')
  await expect(row(page, '蒸蛋')).toContainText('100 kcal')
  await expect(row(page, '紙包魚')).toHaveCount(0)
})

test('取代前另一個分頁已改名，過期的預覽不能覆蓋較新的餐點', async ({ page }) => {
  await navigate(page, '飲食')
  await add(page, data('豆腐飯', 320))
  await more(page, '豆腐飯')
  await btn(page, '重新匯入這道').tap()
  await reply(page).fill(JSON.stringify({ dishes: [data('油豆腐飯', 410)] }))
  const other = await page.context().newPage()
  await other.clock.setFixedTime(new Date('2026-03-02T12:00:00+08:00'))
  await other.goto('/')
  await navigate(other, '飲食')
  await row(other, '豆腐飯').tap()
  await btn(other, '重新命名').tap()
  await other.getByLabel('餐點名稱').fill('蔬菜丼')
  await btn(other, '儲存名稱').tap()
  await expect(row(other, '蔬菜丼')).toBeVisible()
  await other.close()
  await btn(page, '確認取代').tap()
  await expect(page.getByRole('alert')).toContainText('原餐點已變更')
  await page.reload()
  await navigate(page, '飲食')
  await expect(row(page, '蔬菜丼')).toContainText('320 kcal')
  await expect(row(page, '油豆腐飯')).toHaveCount(0)
})

test('AI 日誌依實吃重量及份數存為食譜，直接重用仍保留原餐點數值', async ({ page }) => {
  await navigate(page, '飲食')
  await add(page, data('鮮奶燕麥', 320, 400))
  await more(page, '鮮奶燕麥')
  await btn(page, '存為食譜').tap()
  await expect(page.getByLabel(/的實吃重量/)).toHaveValue('400')
  await page.getByLabel('食譜名稱').fill('小杯燕麥')
  await page.getByLabel('這次吃了幾份').fill('2')
  await expect(page.getByText('每份 160 kcal')).toBeVisible()
  await btn(page, '儲存食譜').tap()
  await expect(page.getByText('已將「小杯燕麥」存到我的食譜。')).toBeVisible()
  await btn(page, '新增晚餐').tap()
  await page.getByRole('button', { name: '從食譜' }).tap()
  await page.getByRole('combobox', { name: '食譜' }).selectOption({ label: '小杯燕麥' })
  await expect(page.locator('.meal-preview')).toContainText('今日剩餘 1020 kcal')
  await btn(page, '加入晚餐').tap()
  await expect(row(page, '小杯燕麥')).toContainText('160 kcal')
  await expect(row(page, '鮮奶燕麥')).toContainText('320 kcal')
  await expect(page.locator('.goal-summary')).toContainText('蛋白質 15 / 110 g')
})

test('僅醬料缺值時小芽先提示其他事項，已知值、待補和直接補填仍可使用', async ({ page }) => {
  await navigate(page, '飲食')
  await btn(page, '新增午餐').tap()
  await reply(page).fill(JSON.stringify({ dishes: [{ name: '沙拉', items: [
    { name: '水煮雞肉', grams: 70, kcal: 120, protein: 19, carbs: 0, fat: 5 },
    { name: '和風醬', kind: 'sauce', grams: 10, kcal: 23, carbs: 3, fat: 1 },
  ] }] }))
  await expect(page.locator('.meal-preview')).toContainText('蛋白質 1 項待補')
  await btn(page, '加入午餐（1 道）').tap()
  await expect(page.locator('.goal-summary')).toContainText('已知 19 / 110 g')
  await navigate(page, '首頁')
  await expect(page.locator('#coach-title')).toHaveText('今天想動一動嗎？')
  // 點小芽仍會輪到醬料提示；補填入口始終只有一個。
  await expect(page.getByRole('button', { name: /去補填/ })).toHaveCount(1)
  const title = page.locator('#coach-title')
  for (let i = 0; i < 6 && await title.textContent() !== '醬料有待補資料'; i++) {
    await page.getByRole('button', { name: '點小芽，聽下一個提示' }).tap()
  }
  await expect(title).toHaveText('醬料有待補資料')
  await expect(page.getByRole('button', { name: /去補填/ })).toHaveCount(1)
  await page.getByRole('button', { name: /去補填/ }).tap()
  await expect(page.getByLabel('名稱', { exact: true })).toHaveValue('和風醬')
  await expect(page.getByLabel('蛋白質 g')).toBeFocused()
})
