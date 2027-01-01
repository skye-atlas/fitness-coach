import type { Page } from '@playwright/test'
import { expect, navigate, test } from './fixtures'

// 今天是 3/2。推算用近 28 天（2/3 起），後 14 天從 2/17 起。
const day = (ago: number) => new Date(Date.UTC(2026, 2, 2 - ago)).toISOString().slice(0, 10)
type Row = Record<string, unknown>

async function seed(page: Page, data: Record<string, Row[]>) {
  await page.evaluate(rows => new Promise<void>((resolve, reject) => {
    const db = indexedDB.open('fitness-coach')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const tx = db.result.transaction(Object.keys(rows), 'readwrite')
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve()
      for (const [table, items] of Object.entries(rows)) for (const item of items) tx.objectStore(table).put(item)
      db.result.close()
    }
  }), data)
  await page.reload()
}

async function stored(page: Page, table: string) {
  return page.evaluate(name => new Promise<Record<string, unknown>[]>((resolve, reject) => {
    const db = indexedDB.open('fitness-coach')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const rows = db.result.transaction(name).objectStore(name).getAll()
      rows.onerror = () => reject(rows.error)
      rows.onsuccess = () => resolve(rows.result)
      db.result.close()
    }
  }), table)
}

const settings = (extra: Row = {}) => ({
  id: 'main', kcalGoal: 1600, proteinGoal: 105, carbGoal: 180, fatGoal: 50, tdee: 1600, tdeeSource: 'manual', targetBodyFat: 27,
  sex: 'female', birthYear: 1996, heightCm: 162, activity: 'light', goalType: 'weight', pace: 'gentle',
  weeklyWorkoutGoal: 2, weeklyCardioMinutes: 60, phase: 'recomp', planStartDate: '2026-01-10', planStartWeight: 59, ...extra,
})
const days = (count: number, start = 1) => Array.from({ length: count }, (_, i) => i + start)
const meals = (kcal: number, list = days(27)) => list.map(ago => ({ date: day(ago), meal: 'lunch', name: '當日合計', kcal }))
const weights = (at: (ago: number) => number, list = days(28, 0)) => list.map(ago => ({ date: day(ago), weight: at(ago) }))
const waist = (logs: Row[], values: Record<number, number>) =>
  logs.map(l => ({ ...l, ...Object.fromEntries(Object.entries(values).filter(([ago]) => day(+ago) === l.date).map(([, v]) => ['waist', v])) }))
/** 兩個動作在三週前與近期各做一次 */
const lifts = (before: number, now: number) => [20, 3].map(ago => ({
  date: day(ago), finished: true,
  sets: [1, 2].map(exerciseId => ({ exerciseId, weight: ago === 20 ? before : now, reps: 10, timed: false })),
}))

async function openEnergy(page: Page) {
  await navigate(page, '體態')
  await page.getByRole('tab', { name: '能量分析' }).click()
  await expect(page.getByRole('heading', { name: '每日能量消耗' })).toBeVisible()
}

test('不尋常的飲食紀錄批次確認，不預先選好，排除後可以改回來', async ({ page }) => {
  await seed(page, {
    settings: [settings({ phase: 'cut', targetWeight: 56 })],
    bodyLogs: weights(() => 59),
    mealLogs: [
      ...meals(1600, days(24, 4)),
      { date: day(1), meal: 'breakfast', slot: 'drink', name: '固定飲品', kcal: 1000 },
      { date: day(2), meal: 'lunch', name: '午餐', kcal: 700 },
      { date: day(3), meal: 'dinner', name: '大餐', kcal: 2900 },
    ],
  })
  await openEnergy(page)
  const review = page.getByRole('region', { name: '先確認 3 天的飲食紀錄' })
  await expect(review.getByRole('group')).toHaveText([/3月1日.*只有固定早餐/, /2月28日.*比平常少很多/, /2月27日.*可能重複記錄/])
  await expect(review.getByRole('button', { pressed: true })).toHaveCount(0)
  await expect(review.getByRole('button', { name: '儲存確認（0 / 3）' })).toBeDisabled()
  await expect(page.getByText(/確認完上面的日期後/)).toBeVisible()
  await review.getByRole('group', { name: '3月1日' }).getByRole('button', { name: '有漏記' }).click()
  await review.getByRole('group', { name: '2月28日' }).getByRole('button', { name: '有漏記' }).click()
  await review.getByRole('button', { name: '儲存確認（2 / 3）' }).click()
  const left = page.getByRole('region', { name: '先確認 1 天的飲食紀錄' })
  await left.getByRole('button', { name: '確實吃這樣' }).click()
  await left.getByRole('button', { name: '儲存確認（1 / 1）' }).click()
  await expect(page.getByText(/先確認/)).toHaveCount(0)
  const logged = page.locator('.macro').filter({ hasText: '計入的飲食天數' })
  await expect(logged).toContainText('25 / 21 天')
  expect((await stored(page, 'dayMarks')).map(m => [m.date, m.dietDone])).toEqual([[day(3), true], [day(2), false], [day(1), false]])

  await page.reload()
  await openEnergy(page)
  await expect(page.getByText(/先確認/)).toHaveCount(0)
  await page.getByText('已排除 2 天').click()
  await page.getByRole('button', { name: /2月28日.*改為計入/ }).click()
  await expect(logged).toContainText('26 / 21 天')
  await expect(page.getByText('已排除 1 天')).toBeVisible()
})

test('體重集中在後半段時只給參考範圍，補齊分布後才能調整', async ({ page }) => {
  // 後 14 天 11 筆、前 14 天只有 2 筆，總數與跨度都足夠。
  const late = days(11, 0), early = [22, 25]
  await seed(page, { settings: [settings()], bodyLogs: weights(() => 59, [...late, ...early]), mealLogs: meals(2000) })
  await openEnergy(page)
  await expect(page.locator('.macro').filter({ hasText: /^前 14 天的體重/ })).toContainText('2 / 3 天')
  await expect(page.getByText(/每日消耗大約在 1900–2100 kcal 之間/)).toBeVisible()
  await expect(page.getByText(/先當參考就好/)).toBeVisible()
  await expect(page.getByRole('button', { name: /預覽調整/ })).toHaveCount(0)
  await seed(page, { bodyLogs: weights(() => 59, [18]) })
  await openEnergy(page)
  await expect(page.getByText(/先回頭核對/)).toBeVisible()
  await page.getByRole('button', { name: '預覽調整後的計畫' }).click()
  await expect(page.locator('.adjust-preview')).toContainText('1600 → 1750 kcal')
})

test('沒計入的日子集中在週末時提醒，不阻擋校正', async ({ page }) => {
  // 2/7、2/8、2/14、2/15 都是週末。
  const skip = [23, 22, 16, 15]
  await seed(page, { settings: [settings()], bodyLogs: weights(() => 59), mealLogs: meals(1800, days(27).filter(d => !skip.includes(d))) })
  await openEnergy(page)
  await expect(page.getByText(/沒計入的 4 天裡有 4 天是週末/)).toBeVisible()
  await expect(page.getByRole('button', { name: '預覽調整後的計畫' })).toBeVisible()
})

test.describe('重組期間體重上升、推算偏低', () => {
  // 每天 +0.03 kg：推算消耗為 1600 − 231 ≈ 1370，低於目前的 1600。
  const rising = weights(ago => 59 - ago * 0.03)
  const cases: [label: string, waists: Record<number, number>, sessions: Row[], text: RegExp, adjustable: boolean][] = [
    ['腰圍下降', { 21: 72, 0: 71 }, [], /腰圍在下降，代表體態正往好的方向走/, false],
    ['沒有腰圍', {}, [], /要有腰圍才能判斷/, false],
    ['腰圍持平、肌力下滑', { 21: 72, 0: 72 }, lifts(30, 25), /可能是吃不夠或恢復不足/, false],
    ['腰圍持平、肌力無法比較', { 21: 72, 0: 72.2 }, [], /這次建議先調整 -110 kcal/, true],
    ['腰圍上升、肌力進步', { 21: 72, 0: 73 }, lifts(20, 25), /這次建議先調整 -110 kcal/, true],
  ]
  for (const [label, waists, sessions, text, adjustable] of cases) {
    test(label, async ({ page }) => {
      await seed(page, { settings: [settings()], bodyLogs: waist(rising, waists), mealLogs: meals(1600), sessions })
      await openEnergy(page)
      await expect(page.getByText(text)).toBeVisible()
      await expect(page.getByRole('button', { name: '預覽調整後的計畫' })).toHaveCount(adjustable ? 1 : 0)
    })
  }

  test('腰圍持平、肌力進步時延後 14 天，到期仍偏低才建議', async ({ page }) => {
    const data = { bodyLogs: waist(rising, { 21: 72, 0: 72 }), mealLogs: meals(1600), sessions: lifts(20, 25) }
    await seed(page, { settings: [settings()], ...data })
    await openEnergy(page)
    await page.getByRole('button', { name: '先維持，14 天後再評估' }).click()
    await expect(page.getByText(/已延後到 2026-03-16 再評估/)).toBeVisible()
    expect((await stored(page, 'settings'))[0]).toMatchObject({ tdee: 1600, kcalGoal: 1600, calDeferUntil: '2026-03-16' })
    // 視為延後的日期已到。
    await seed(page, { settings: [settings({ calDeferUntil: day(0) })] })
    await openEnergy(page)
    await page.getByRole('button', { name: '預覽調整後的計畫' }).click()
    await page.getByRole('button', { name: '確認調整' }).click()
    await expect(page.getByText(/已調整：每日消耗 1490 kcal、每日熱量目標 1490 kcal/)).toBeVisible()
    expect((await stored(page, 'settings'))[0]).not.toHaveProperty('calDeferUntil')
  })

  test('減脂計畫不套用重組的保護', async ({ page }) => {
    await seed(page, { settings: [settings({ phase: 'cut', targetWeight: 56, kcalGoal: 1440 })], bodyLogs: rising, mealLogs: meals(1600) })
    await openEnergy(page)
    await expect(page.getByRole('button', { name: '預覽調整後的計畫' })).toBeVisible()
  })
})

test('規劃採用近 14 天平均，單次體脂起伏不改變目標，並保存計算基準', async ({ page }) => {
  await seed(page, {
    settings: [settings({ phase: 'cut', targetWeight: 52, goalType: 'bodyFat', targetBodyFat: 24 })],
    bodyLogs: [
      { date: day(30), weight: 65, bodyFat: 40 },
      { date: day(7), weight: 59, bodyFat: 34 }, { date: day(3), weight: 59, bodyFat: 33 }, { date: day(0), weight: 59, bodyFat: 30.5 },
    ],
  })
  await navigate(page, '設定')
  const profile = page.getByRole('region', { name: '個人資料' })
  await profile.getByRole('button', { name: /個人資料/ }).tap()
  await profile.getByText(/查看規劃依據/).tap()
  await expect(profile.getByText(/規劃目標時採用體重 59.0 kg（近 14 天 3 筆平均）、體脂率 32.5%（近 14 天 3 筆平均）/)).toBeVisible()
  await expect(page.getByText(/選低一級/)).toHaveCount(0)
  await page.getByRole('button', { name: '重新規劃目標' }).click()
  // 59 × (1 − 0.325) ÷ 0.76 = 52.4；只看最後一筆會是 54.0。
  await expect(page.locator('.plan-projection .stat-value').first()).toHaveText('52.4 kg')
  await page.getByRole('button', { name: '調整目前計畫' }).click()
  await page.getByText('查看計畫詳情').click()
  await expect(page.getByText(/計算基準：依體重 59.0 kg（近 14 天 3 筆平均）/)).toBeVisible()
})

test('切換到體態重組：預覽差異、不設目標體重、熱量等於每日消耗，取消不改設定', async ({ page }) => {
  await seed(page, {
    settings: [settings({ phase: 'cut', targetWeight: 51.2, goalType: 'bodyFat', targetBodyFat: 24, tdee: 1570, kcalGoal: 1410, tdeeSource: 'calibrated' })],
    bodyLogs: weights(() => 59, days(5, 0)),
  })
  const before = await stored(page, 'settings')
  await navigate(page, '設定')
  const open = page.getByRole('button', { name: '重新規劃目標' })
  await open.click()
  await page.getByRole('tab', { name: '體態重組' }).click()
  const diff = page.locator('.adjust-preview')
  await expect(diff).toContainText('51.2 kg（體脂 24%） → 體態重組')
  await expect(diff).toContainText('1410 kcal → 1570 kcal')
  await expect(page.locator('.plan-projection')).toHaveCount(0)
  await page.getByRole('button', { name: '取消' }).click()
  expect(await stored(page, 'settings')).toEqual(before)

  await open.click()
  await page.getByRole('tab', { name: '體態重組' }).click()
  const ref = page.getByLabel(/目標體脂率 %（選填/)
  await ref.fill('15')
  await expect(page.getByRole('alert')).toContainText('21% 以上')
  await expect(page.getByRole('button', { name: '開始新階段' })).toBeDisabled()
  await ref.fill('26')
  // 最長的目標文字也不能蓋住標籤，或超出卡片。
  await expect(diff).toContainText('體態重組（參考體脂 26%）')
  expect(await diff.locator('li').evaluateAll(rows => rows.every(row => {
    const [label, value] = [...row.children].map(el => el.getBoundingClientRect())
    const text = document.createRange()
    text.selectNodeContents(row.children[0])
    return text.getBoundingClientRect().right <= value.left && text.getClientRects().length === 1
      && label.left >= row.getBoundingClientRect().left && value.right <= row.getBoundingClientRect().right + 1
  }))).toBe(true)
  await page.getByRole('button', { name: '開始新階段' }).click()
  const plan = page.getByRole('region', { name: '目前計畫' })
  await expect(plan).toContainText('長期參考體脂率 26%')
  const [after] = await stored(page, 'settings')
  expect(after).toMatchObject({ phase: 'recomp', kcalGoal: 1570, tdee: 1570, tdeeSource: 'calibrated', targetBodyFat: 26, planStartDate: day(0) })
  expect(after).not.toHaveProperty('targetWeight')
  await open.click()
  await expect(page.getByRole('tab', { name: '體態重組', selected: true })).toBeVisible()
  await expect(ref).toHaveValue('26')
  await expect(page.getByText('和目前計畫相同，沒有變動。')).toBeVisible()

  await navigate(page, '體態')
  const progress = page.getByRole('region', { name: '目標進度' })
  await expect(progress).toContainText('長期參考體脂率 26%')
  await expect(progress).toContainText('還在累積資料')
  await expect(progress.locator('.milestones')).toHaveCount(0)
  await navigate(page, '首頁')
  await expect(page.getByRole('region', { name: '每週回顧' })).toContainText('持續觀察')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test.describe('體態重組的四種判定', () => {
  const cases: [label: string, waists: Record<number, number>, sessions: Row[], rise: number, headline: string][] = [
    ['體態改善', { 21: 72, 0: 71.5 }, lifts(25, 25), 0, '體態改善：腰圍 72.0 → 71.5 cm，肌力維持住了'],
    ['訓練進步', { 21: 72, 0: 72.4 }, lifts(20, 22.5), 0, '訓練進步：腰圍穩定，肌力在上升'],
    ['變化不明顯', { 21: 72, 0: 72 }, lifts(25, 25), 0, '持續觀察：目前變化還不明顯'],
    ['缺腰圍', {}, lifts(20, 22.5), 0, '持續觀察：還在累積資料'],
    ['肌力下滑', { 21: 72, 0: 71 }, lifts(25, 20), 0, '需要檢視：主要動作的表現比前幾週下滑'],
    ['腰圍與體重上升', { 21: 72, 0: 73 }, lifts(20, 22.5), 0.06, '需要檢視：腰圍在上升'],
    ['體重下降太快', { 21: 72, 0: 71 }, lifts(25, 25), -0.15, '體重每週下降 1.05 kg，超過體重的 1%'],
  ]
  for (const [label, waists, sessions, rise, headline] of cases) {
    test(label, async ({ page }) => {
      await seed(page, { settings: [settings()], bodyLogs: waist(weights(ago => 59 - ago * rise), waists), mealLogs: meals(1600, days(7)), sessions })
      const review = page.getByRole('region', { name: '每週回顧' })
      await expect(review).toContainText(headline)
      await navigate(page, '體態')
      await expect(page.getByRole('region', { name: '目標進度' })).toContainText(headline)
    })
  }
})
