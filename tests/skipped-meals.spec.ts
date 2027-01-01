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

test('未食用不產生零熱量餐點，早餐試算、分配與小芽會略過這些餐次', async ({ page }) => {
  await navigate(page, '飲食')
  const panel = page.getByRole('region', { name: '餐次分配' })
  const trial = panel.getByRole('checkbox', { name: '納入預定早餐試算' })
  const dinner = panel.getByRole('row').filter({ hasText: '晚餐' })
  await button(page, '標記午餐未食用').tap()
  await button(page, '查看餐次分配').tap()
  await expect(panel.getByRole('button', { name: '記錄午餐' })).toHaveCount(0)
  await expect(panel.getByRole('group', { name: '午晚餐比例' })).toHaveCount(0)
  await expect(dinner).toContainText('約 1500 kcal')
  await trial.check()
  await expect(dinner).toContainText('約 1036 kcal')
  await button(page, '標記早餐未食用').tap()
  await expect(trial).toHaveCount(0)
  await expect(page.locator('#breakfast-card')).toHaveCount(0)
  await expect(dinner).toContainText('約 1500 kcal')
  await expect(button(page, '標記今天已記完')).toHaveCount(0)
  await page.reload()
  const daily = page.getByRole('region', { name: '今日飲食' })
  await expect(daily.getByText('本餐未食用')).toHaveCount(2)
  await expect(page.locator('#breakfast-card')).toHaveCount(0)
  await expect(page.getByRole('img', { name: /今日已攝取 0，目標 1500/ })).toBeVisible()
  // 測試時鐘固定中午，午餐標記未食用後，小芽應直接帶到晚餐。
  await page.getByRole('region', { name: '先記下今天的一餐' }).getByRole('button', { name: /記錄一餐/ }).tap()
  await expect(page.getByRole('heading', { name: '新增晚餐' })).toBeVisible()
  await button(page, '返回日誌').tap()
  await button(page, '取消早餐未食用').tap()
  await expect(page.getByRole('button', { name: /使用固定早餐/ })).toContainText('464 kcal')
  await button(page, '查看餐次分配').tap()
  await expect(trial).not.toBeChecked()
  await expect(button(page, '取消午餐未食用')).toBeVisible()
})

test('已標記沒吃晚餐，午餐預覽不再建議晚餐；實際新增餐點只清除該餐標記', async ({ page }) => {
  await navigate(page, '飲食')
  await button(page, '標記晚餐未食用').tap()
  await button(page, '標記點心未食用').tap()
  await button(page, '標記午餐未食用').tap()
  await fillLunch(page)
  const preview = page.getByRole('region', { name: '加入這份餐點後' })
  await expect(preview).toContainText('今日剩餘 820 kcal')
  await expect(preview).not.toContainText('晚餐參考')
  await button(page, '加入午餐').tap()
  await expect(page.getByRole('region', { name: '今日營養總結' })).toContainText('距目標 820 kcal')
  await expect(button(page, '取消午餐未食用')).toHaveCount(0)
  await button(page, '標記今天已記完').tap()
  await expect(page.getByRole('region', { name: '今天的飲食回顧' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: '今天的飲食已確認' })).toBeVisible()
  await navigate(page, '飲食')
  await page.getByRole('button', { name: /今天已記完/, pressed: true }).tap()
  await expect(button(page, '取消點心未食用')).toBeVisible()
  await button(page, '取消晚餐未食用').tap()
  await button(page, '查看餐次分配').tap()
  const panel = page.getByRole('region', { name: '餐次分配' })
  await expect(panel.getByRole('row').filter({ hasText: '晚餐' })).toContainText('約 820 kcal')
  await expect(panel.getByRole('row').filter({ hasText: '午餐' })).toContainText('680 kcal')
})

test('昨天的飲食確認區分沒吃與漏記，回答、復原和重新開啟均保留未食用狀態', async ({ page }) => {
  await navigate(page, '飲食')
  await button(page, '前一天').tap()
  await button(page, '標記早餐未食用').tap()
  await fillLunch(page)
  await button(page, '加入午餐').tap()
  await expect(page.locator('.goal-summary')).toContainText('680 / 1500')
  await navigate(page, '首頁')
  const confirm = page.locator('#day-confirm')
  await expect(confirm).toContainText('早餐未食用，晚餐尚未記錄')
  await button(page, '都記完了').tap()
  await button(page, '復原昨天的回答').tap()
  await expect(confirm).toContainText('早餐未食用，晚餐尚未記錄')
  await button(page, '沒記完，略過').tap()
  await expect(confirm).toContainText('昨天不會計入推算')
  await page.reload()
  await navigate(page, '飲食')
  await expect(page.getByRole('button', { name: /使用固定早餐/ })).toBeVisible()
  await button(page, '前一天').tap()
  await expect(button(page, '取消早餐未食用')).toBeVisible()
  await expect(page.getByText(/你標過這天沒記完/)).toBeVisible()
})

test('標明沒吃早餐仍不會預選漏記午餐或熱量偏低的日子，三餐都有交代才預勾', async ({ page }) => {
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('fitness-coach')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction(['mealLogs', 'dayMarks'], 'readwrite')
      for (const [date, lunch, dinner] of [
        ['2026-02-28', undefined, 1200], ['2026-02-27', 600, 600], ['2026-02-26', 300, 300],
      ] as const) {
        tx.objectStore('dayMarks').add({ date, skippedMeals: ['breakfast'] })
        if (lunch) tx.objectStore('mealLogs').add({ date, meal: 'lunch', name: '測試午餐', kcal: lunch })
        tx.objectStore('mealLogs').add({ date, meal: 'dinner', name: '測試晚餐', kcal: dinner })
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  const card = page.locator('#day-confirm')
  const incomplete = card.getByRole('checkbox', { name: /2月28日/ })
  await expect(incomplete).toHaveAccessibleName(/早餐未食用，午餐尚未記錄/)
  await expect(incomplete).not.toBeChecked()
  await expect(card.getByRole('checkbox', { name: /2月27日/ })).toBeChecked()
  await expect(card.getByRole('checkbox', { name: /2月26日/ })).not.toBeChecked()
  await expect(button(page, '計入 1 天、略過 2 天')).toBeVisible()
  await button(page, '展開每週回顧').tap()
  await expect(page.getByRole('region', { name: '每週回顧' })).toContainText('確認記完 0 / 7 天')
})

test('略過固定早餐後，小芽以餐點及食材名稱提示缺值，補填後只更新該食材', async ({ page }) => {
  await navigate(page, '飲食')
  await button(page, '標記早餐未食用').tap()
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
  await expect(button(page, '取消早餐未食用')).toBeVisible()
  await expect(page.getByRole('button', { name: /紅茶鮮奶凍/ })).not.toContainText('待補填')
})
