import { expect, navigate, test } from './fixtures'

test('昨日和更早的飲食自動計入，保留舊版明確排除的日期，不再逐日詢問', async ({ page }) => {
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('fitness-coach')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction(['mealLogs', 'dayMarks'], 'readwrite')
      for (const [date, kcal] of [['2026-03-01', 400], ['2026-02-28', 600], ['2026-02-27', 800]]) {
        tx.objectStore('mealLogs').add({ date, meal: 'lunch', name: '飯盒', kcal })
      }
      tx.objectStore('dayMarks').put({ date: '2026-02-28', dietDone: true })
      tx.objectStore('dayMarks').put({ date: '2026-02-27', dietDone: false })
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  const review = page.getByRole('region', { name: '每週回顧' })
  await expect(review).toContainText('計入 2 / 7 天')
  await expect(review).toContainText('平均 500 kcal')
  await expect(page.getByText(/昨天.*記完|這幾天的飲食記完/)).toHaveCount(0)
  await expect(page.locator('#day-confirm')).toHaveCount(0)
  await navigate(page, '體態')
  await page.getByRole('tab', { name: '能量分析' }).tap()
  await expect(page.locator('#day-confirm')).toHaveCount(0)
  await navigate(page, '飲食')
  for (const kcal of [400, 600, 800]) {
    await page.getByRole('button', { name: '前一天' }).tap()
    await expect(page.locator('.goal-summary')).toContainText(kcal + ' / 1500')
    await expect(page.getByRole('button', { name: /已記完|取消確認/ })).toHaveCount(0)
    await expect(page.locator('.diary-date')).not.toContainText('已確認')
  }
  await expect(page.getByText('這天曾標為沒記完，未納入統計。')).toBeVisible()
})

test('補記昨日直接更新週平均，移除最後一餐不再把該日當成零熱量', async ({ page }) => {
  await navigate(page, '飲食')
  const prev = page.getByRole('button', { name: '前一天' })
  await prev.tap()
  await page.getByRole('button', { name: '新增晚餐' }).tap()
  await page.getByRole('button', { name: '手動輸入' }).tap()
  await page.getByLabel('名稱', { exact: true }).fill('湯麵')
  await page.getByLabel(/熱量 kcal/).fill('510')
  await page.getByRole('button', { name: '加入晚餐', exact: true }).tap()
  await expect(page.locator('.goal-summary')).toContainText('510 / 1500')
  await expect(page.locator('.day-done')).toHaveCount(0)
  await navigate(page, '首頁')
  const review = page.getByRole('region', { name: '每週回顧' })
  await expect(review).toContainText('計入 1 / 7 天')
  await expect(review).toContainText('平均 510 kcal')
  await navigate(page, '飲食')
  await prev.tap()
  await page.locator('.dish-summary', { hasText: '湯麵' }).tap()
  await page.getByRole('button', { name: '更多操作 湯麵' }).tap()
  await page.getByRole('button', { name: '刪除 湯麵' }).tap()
  await expect(page.getByText('這天還沒有紀錄。')).toBeVisible()
  await navigate(page, '首頁')
  await expect(review).toContainText('計入 0 / 7 天')
  await expect(review).not.toContainText('平均 0 kcal')
})
