import { expect, navigate, test } from './fixtures'

test('週日跨到週一後，運動進度含今天，每週回顧只取已結束的七天', async ({ page }) => {
  async function reopenAt(localTime: string) {
    await page.clock.setFixedTime(new Date(localTime + '+08:00'))
    await page.reload()
  }

  await reopenAt('2026-03-01T23:59:00')
  await page.getByRole('button', { name: /我吃了，記錄早餐/ }).click()
  await expect(page.getByRole('button', { name: /今日早餐已記錄/ })).toBeVisible()
  await navigate(page, '訓練')
  await page.getByRole('tab', { name: '有氧' }).click()
  await expect(page.getByLabel('日期')).toHaveValue('2026-03-01')
  await page.getByLabel('時間 分鐘').fill('25')
  await page.getByRole('button', { name: '儲存有氧紀錄' }).click()
  await expect(page.getByText(/已記錄 .*25 分鐘/)).toBeVisible()
  await navigate(page, '首頁')
  const review = page.getByRole('region', { name: '每週回顧' })
  const sunday = page.getByRole('img', { name: '星期日：有氧' })
  await expect(sunday).toBeVisible()
  await expect(review).toContainText('有氧 0 分鐘')

  await reopenAt('2026-03-02T00:01:00')
  await expect(page.getByRole('img', { name: /今日已攝取 0，目標/ })).toBeVisible()
  await expect(sunday).toBeVisible()
  await expect(review).toContainText('02-23 – 03-01')
  await expect(review).toContainText('有氧 25 分鐘')
  await expect(review).toContainText('確認記完 0 / 7 天')
  await page.getByRole('button', { name: '都記完了', exact: true }).click()
  await expect(review).toContainText('確認記完 1 / 7 天')
  await expect(page.getByRole('heading', { name: '昨天記完了嗎？' })).toHaveCount(0)

  // 相隔七日，同一筆紀錄已離開即時進度，仍屬於截至昨天的回顧。
  await reopenAt('2026-03-08T12:00:00')
  await expect(review).toContainText('03-01 – 03-07')
  await expect(review).toContainText('有氧 25 分鐘')
  await expect(review).toContainText('確認記完 1 / 7 天')
  await expect(page.getByText(/有氧 0 次，共 0 分鐘/)).toBeVisible()
  await expect(sunday).toHaveCount(0)
  await reopenAt('2026-03-09T12:00:00')
  await expect(review).toContainText('03-02 – 03-08')
  await expect(review).toContainText('有氧 0 分鐘')
  await expect(review).toContainText('確認記完 0 / 7 天')
})
