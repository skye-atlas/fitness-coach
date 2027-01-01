import type { Page } from '@playwright/test'
import { expect, navigate, test } from './fixtures'

type RecordSet = { date: string; reps: number[]; kg?: number; timed?: boolean; name?: string }

async function fillHistory(page: Page, rows: RecordSet[]) {
  await page.evaluate(input => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('fitness-coach')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['exercises', 'sessions'], 'readwrite')
      const all = tx.objectStore('exercises').getAll()
      all.onsuccess = () => {
        for (const { date, reps, kg, timed, name } of input) {
          const exercise = all.result.find(e => e.name === (name ?? '腿推'))
          const sets = reps.map(n => ({ exerciseId: exercise.id, reps: n, weight: kg ?? 40, timed }))
          tx.objectStore('sessions').add({ date, sets, finished: true })
        }
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), rows)
  await page.reload()
  await navigate(page, '訓練')
}

test('動作趨勢合計同日實際組數，僅以選定當天以前的同重量組數比較', async ({ page }) => {
  await fillHistory(page, [
    { date: '2026-02-02', reps: [15] }, // 近四週開始前一天，仍列入個人最佳
    { date: '2026-02-03', reps: [7] },
    { date: '2026-02-23', reps: [10, 10] },
    { date: '2026-03-02', reps: [12] },
    { date: '2026-03-02', reps: [12] },
  ])
  await page.getByRole('button', { name: '查看腿推趨勢' }).first().tap()
  const trend = page.getByRole('region', { name: '腿推趨勢' })
  await expect(trend).toContainText('距上次 7 天')
  await expect(trend).toContainText('20 → 24 次（+4 次）')
  await expect(trend).toContainText('單組最佳 15 次')
  await expect(trend.locator('.trend-weeks > div')).toHaveText([
    /02-03.*02-09.*1 組/, /02-10.*02-16.*—/, /02-17.*02-23.*2 組/, /02-24.*03-02.*2 組/,
  ])
  await page.getByRole('button', { name: '收合腿推趨勢' }).tap()
  const earlier = page.locator('.day-card').nth(1)
  await earlier.locator('.day-head').tap()
  await earlier.getByRole('button', { name: '查看腿推趨勢' }).tap()
  await expect(trend).toContainText('組數不同，單組最高 +3 次')
  await expect(trend).not.toContainText('03-02')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('舊計次和新計時分開，換重量時不誤報進步', async ({ page }) => {
  await fillHistory(page, [
    { date: '2026-02-26', name: '棒式', timed: true, kg: 0, reps: [25] },
    { date: '2026-03-01', name: '棒式', timed: false, kg: 0, reps: [60] },
    { date: '2026-03-02', name: '棒式', timed: true, kg: 0, reps: [30] },
    { date: '2026-03-01', kg: 40, reps: [12] },
    { date: '2026-03-02', kg: 45, reps: [10] },
  ])
  await page.getByRole('button', { name: '查看棒式趨勢' }).tap()
  const timed = page.getByRole('region', { name: '棒式趨勢' })
  await expect(timed).toContainText('25 → 30 秒（+5 秒）')
  await expect(timed).toContainText('單組最佳 30 秒')
  await expect(timed).not.toContainText('60 秒')
  await page.getByRole('button', { name: '查看腿推趨勢' }).tap()
  await expect(page.getByRole('region', { name: '腿推趨勢' })).toContainText('上次沒有 45 kg 的紀錄，暫不比較')
})

test('自動推薦避開昨天做過的相同動作，換回時標明日期並保留前次重量', async ({ page }) => {
  await fillHistory(page, [{ date: '2026-03-01', reps: [12, 12] }])
  await page.getByRole('button', { name: '幫我排今天的課表' }).tap()
  const first = page.locator('.rec-list li').first()
  await expect(first.locator('strong')).toHaveText('高腳杯深蹲')
  await expect(first).toContainText('昨天練過腿推')
  for (const name of ['高腳杯深蹲', '深蹲', '保加利亞分腿蹲']) {
    await first.getByRole('button', { name: `把${name}換成另一個動作` }).tap()
  }
  await expect(first.locator('strong')).toHaveText('腿推')
  await expect(first).toContainText('昨天練過 · 03-01')
  await expect(first).not.toContainText('可小幅加重')
  await page.getByRole('button', { name: '用這份課表開始訓練' }).tap()
  const player = page.getByRole('dialog', { name: '訓練模式' })
  await expect(player.getByLabel('重量 kg', { exact: true })).toHaveValue('40')
  await expect(player).not.toContainText('可小幅加重')
})
