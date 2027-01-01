import { expect, navigate, test } from './fixtures'

test('批次確認清楚區分未回答、略過與計入，可復原後改選', async ({ page }) => {
  // 三餐都記了，目標 1500。600 不預勾，1200 預勾。
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('fitness-coach')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('mealLogs', 'readwrite')
      for (const [date, kcal] of [['2026-02-28', 200], ['2026-02-27', 400]]) {
        for (const meal of ['breakfast', 'lunch', 'dinner']) {
          tx.objectStore('mealLogs').add({ date, meal, name: '合成餐點', kcal })
        }
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  const card = page.locator('#day-confirm')
  const lower = card.getByRole('checkbox', { name: /2月28日/ })
  const higher = card.getByRole('checkbox', { name: /2月27日/ })
  await expect(card).toContainText(/三餐.*60%/)
  await expect(lower).not.toBeChecked()
  await expect(higher).toBeChecked()
  const submit = card.getByRole('button', { name: '計入 1 天、略過 1 天' })
  await expect(submit).toBeVisible()
  await card.getByRole('button', { name: '稍後回答' }).click()
  await expect(submit).not.toBeVisible()
  await page.reload()
  await expect(submit).toBeVisible()
  await submit.click()
  const undo = card.getByRole('button', { name: /復原並重新勾選/ })
  await expect(undo).toBeVisible()
  await undo.click()
  await expect(higher).toBeChecked()
  await lower.check()
  await higher.uncheck()
  await submit.click()
  await expect(undo).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: /我吃了，記錄早餐/ })).toBeEnabled()
  await expect(card).toHaveCount(0)
  await navigate(page, '飲食')
  const prev = page.getByRole('button', { name: '前一天' })
  await prev.click()
  await prev.click()
  await expect(page.getByRole('button', { name: /這天已記完/, pressed: true })).toBeVisible()
  await prev.click()
  await expect(page.getByText(/你標過這天沒記完/)).toBeVisible()
})
