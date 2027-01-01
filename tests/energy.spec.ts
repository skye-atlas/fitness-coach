import type { Page } from '@playwright/test'
import { expect, navigate, test } from './fixtures'

// 以 3/2 為今天，只在各測試的獨立資料庫補入多日紀錄。操作和檢查仍從介面進行。
const day = (ago: number) => new Date(Date.UTC(2026, 2, 2 - ago)).toISOString().slice(0, 10)
const weights = (weight: (ago: number) => number) =>
  Array.from({ length: 28 }, (_, ago) => ({ date: day(ago), weight: weight(ago) }))

async function loadTimeline(page: Page, bodyLogs: { date: string; weight: number }[], intake: number, planned = true) {
  const goals = { kcalGoal: 1800, proteinGoal: 115, carbGoal: 211, fatGoal: 55, tdee: 2000, weeklyWorkoutGoal: 2, weeklyCardioMinutes: 60 }
  const settings = {
    ...goals, id: 'main', tdeeSource: 'manual', targetBodyFat: 27, sex: 'female', birthYear: 1996,
    heightCm: 160, activity: 'moderate', goalType: 'weight', targetWeight: 60, pace: 'gentle',
    phase: 'cut', planStartDate: '2026-01-01', planStartWeight: 68,
  }
  const mealLogs = Array.from({ length: 21 }, (_, i) => ({ date: day(i + 1), meal: 'lunch', name: '當日合計', kcal: intake }))
  const data = {
    bodyLogs, mealLogs, dayMarks: mealLogs.map(({ date }) => ({ date, dietDone: true })),
    ...(planned ? {
      settings: [settings],
      goalHistory: [{ ...goals, date: settings.planStartDate, source: 'plan', kind: 'new', startWeight: 68, targetWeight: 60 }],
    } : {}),
  }
  await seedTimeline(page, data)
  const review = page.getByRole('region', { name: '每週回顧' })
  await expect(review).toContainText('計入 7 / 7 天')
  const expand = review.getByRole('button', { name: '展開每週回顧' })
  if (await expand.isVisible()) await expand.click()
}

async function seedTimeline(page: Page, data: Record<string, object[]>) {
  await page.evaluate(rows => new Promise<void>((resolve, reject) => {
    const db = indexedDB.open('fitness-coach')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const tx = db.result.transaction(Object.keys(rows), 'readwrite')
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve()
      for (const [table, items] of Object.entries(rows)) {
        for (const item of items) tx.objectStore(table).put(item)
      }
      db.result.close()
    }
  }), data)
  await page.reload()
}

test('攝取偏低的日子先確認再推算，略過空白日和舊版沒記完的日期，今天記完後只更新能量分析', async ({ page }) => {
  const meal = (ago: number, kcal: number) => ({ date: day(ago), meal: 'dinner', name: '晚餐', kcal })
  await seedTimeline(page, {
    bodyLogs: weights(() => 64),
    mealLogs: [meal(0, 2000), meal(1, 400), meal(2, 800), ...Array.from({ length: 13 }, (_, i) => meal(i + 4, 1800))],
    dayMarks: [
      { date: day(2), dietDone: false },
      { date: day(3), skippedMeals: ['breakfast'] },
      { date: day(4), skippedMeals: ['breakfast'] },
      { date: day(17), dietDone: true },
    ],
  })

  async function checkReview() {
    const review = page.getByRole('region', { name: '每週回顧' })
    await expect(review).toContainText('計入 5 / 7 天')
    await expect(review).toContainText('平均 1520 kcal')
  }
  async function checkEnergy(days: number, average: number) {
    await navigate(page, '體態')
    await page.getByRole('tab', { name: '能量分析' }).click()
    await expect(page.locator('.macro').filter({ hasText: '計入的飲食天數' })).toContainText(`${days} / 21 天`)
    await expect(page.locator('.stat').filter({ hasText: '平均每日攝取' })).toContainText(`${average} kcal`)
  }
  await checkReview()
  await navigate(page, '體態')
  await page.getByRole('tab', { name: '能量分析' }).click()
  const low = page.getByRole('group', { name: '3月1日' })
  await expect(low).toContainText('400 kcal · 比平常少很多')
  await expect(page.getByText('平均每日攝取')).toHaveCount(0)
  await low.getByRole('button', { name: '確實吃這樣' }).click()
  await page.getByRole('button', { name: '儲存確認（1 / 1）' }).click()
  await expect(page.getByText(/先確認/)).toHaveCount(0)
  await checkEnergy(14, 1700)
  await expect(page.getByText(/先當參考就好/)).toBeVisible()
  await expect(page.getByRole('button', { name: /預覽調整/ })).toHaveCount(0)
  await navigate(page, '飲食')
  await page.getByRole('button', { name: '標記今天已記完' }).click()
  await expect(page.getByRole('button', { name: /今天已記完/, pressed: true })).toBeVisible()
  await checkEnergy(15, 1720)
  await navigate(page, '首頁')
  await checkReview()
})

async function storedPlan(page: Page) {
  return page.evaluate(() => new Promise<{ settings: Record<string, unknown>; history: Record<string, unknown>[] }>((resolve, reject) => {
    const db = indexedDB.open('fitness-coach')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const tx = db.result.transaction(['settings', 'goalHistory'])
      const settings = tx.objectStore('settings').get('main')
      const history = tx.objectStore('goalHistory').getAll()
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve({ settings: settings.result, history: history.result })
      db.result.close()
    }
  }))
}

for (const [label, planned, intake] of [
  ['預設目標，推算消耗為負', false, 1500],
  ['正式計畫，推算消耗為負', true, 1500],
  ['推算消耗為正，取整後為零', true, 2314],
  ['推算消耗為正，扣除原赤字後熱量為負', false, 2400],
  ['每日攝取加總溢位', false, Number.MAX_VALUE],
] as const) {
  test(`能量分析拒絕無效校正並保留歷史（${label}）`, async ({ page }) => {
    // 斜率 +0.3，推算消耗為每日攝取減去 2310。
    await loadTimeline(page, weights(ago => 65 - ago * 0.3), intake, planned)
    const before = await storedPlan(page)
    await navigate(page, '體態')
    await page.getByRole('tab', { name: '能量分析' }).click()
    await expect(page.getByRole('alert')).toContainText('核對')
    await expect(page.getByRole('button', { name: /預覽調整|確認調整/ })).toHaveCount(0)
    await page.reload()
    expect(await storedPlan(page)).toEqual(before)
  })
}

test('有效校正可取消，確認才改目標和來源，保留校正前的歷史', async ({ page }) => {
  // 差 300 kcal：只調一半，且剛好是單次上限 150。
  await loadTimeline(page, weights(() => 64), 2050, false)
  const before = await storedPlan(page)
  await navigate(page, '體態')
  await page.getByRole('tab', { name: '能量分析' }).click()
  const preview = page.getByRole('button', { name: '預覽調整後的計畫' })
  await preview.click()
  await expect(page.getByText('調整後的計畫', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '維持目前計畫' }).click()
  expect(await storedPlan(page)).toEqual(before)
  await preview.click()
  await page.getByRole('button', { name: '確認調整' }).click()
  await expect(page.getByRole('status').filter({ hasText: '已調整' })).toContainText('每日熱量目標 1650 kcal')
  await expect(page.getByText(/滿 14 天後（2026-03-16）再評估/)).toBeVisible()
  await expect(preview).toHaveCount(0)
  await page.reload()
  const after = await storedPlan(page)
  expect(after.settings).toMatchObject({ tdee: 1900, kcalGoal: 1650, tdeeSource: 'calibrated' })
  expect(after.history).toMatchObject([{ source: 'baseline', kcalGoal: 1500 }, { source: 'calibrated', kcalGoal: 1650 }])
  await navigate(page, '設定')
  await page.getByText('查看計畫詳情').tap()
  await expect(page.getByText(/數值來源：依紀錄校正/)).toBeVisible()
  await expect(page.getByText(/目前用的是預設數值/)).toHaveCount(0)
})

test('設定頁將攝取和消耗並排，現行目標與規劃預覽互相獨立', async ({ page }) => {
  await loadTimeline(page, weights(() => 64), 1800)
  await navigate(page, '設定')
  const current = page.getByRole('region', { name: '目前計畫' })
  const profile = page.getByRole('region', { name: '個人資料' })
  await expect(page.locator('main > .card').first()).toHaveAttribute('aria-label', '目前計畫')
  await expect(profile.getByLabel('出生年（西元）')).toBeHidden()
  await profile.getByRole('button', { name: /個人資料/ }).tap()
  await expect(profile.getByLabel('出生年（西元）')).toHaveValue('1996')
  await expect(profile.getByLabel('日常活動量')).toHaveValue('moderate')
  await profile.getByText(/查看規劃依據/).tap()
  await expect(profile.getByText(/最近體重 64.0 kg/)).toBeVisible()
  await profile.getByRole('button', { name: /個人資料/ }).tap()
  const daily = current.locator(':scope > .plan-numbers .plan-energy .stat-value')
  await expect(daily).toHaveText(['1800 kcal', '2000 kcal'])
  await expect(current.locator('.plan-macros .stat-value')).toHaveText(['115 g', '211 g', '55 g'])
  await expect(current.locator('.plan-training .stat-value')).toHaveText(['2 天', '60 分鐘'])
  const details = current.getByText('查看計畫詳情')
  const start = current.getByText(/本階段從 2026-01-01 開始/)
  await expect(start).toBeHidden()
  await details.tap()
  await expect(start).toBeVisible()
  await expect(current.getByText(/理論達成時間約 22 週/)).toBeVisible()
  await details.tap()
  await current.getByRole('button', { name: '重新規劃目標' }).tap()
  await page.getByRole('tab', { name: '維持體重' }).tap()
  await expect(current.locator('.planner-result .plan-energy .stat-value')).toHaveText(['2000 kcal', '2000 kcal'])
  await expect(daily).toHaveText(['1800 kcal', '2000 kcal'])
  expect(await current.locator('.plan-energy .stat-value').evaluateAll(els => els.every(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return el.scrollWidth <= el.clientWidth && range.getBoundingClientRect().height <= el.clientHeight
  }))).toBe(true)
})

test('體態先列最近五筆，能展開一個月前的紀錄再收合，不影響趨勢與補登', async ({ page }) => {
  const bodyLogs = Array.from({ length: 32 }, (_, ago) => ({
    date: day(ago), weight: 60 + ago / 10, bodyFat: 28, waist: 75,
  }))
  await seedTimeline(page, { bodyLogs })
  await navigate(page, '體態')
  const history = page.getByRole('region', { name: '歷史紀錄' })
  const trend = page.getByRole('region', { name: '變化趨勢' })
  const dates = history.locator('time')
  const recent = bodyLogs.slice(0, 5).map(l => l.date)
  await expect(dates).toHaveText(recent)
  await expect(trend).toContainText('32 筆量測')
  await expect(history.getByRole('button', { name: '收合' })).toHaveCount(0)
  await page.getByRole('button', { name: /記錄或更新身體數據/ }).tap()
  await page.getByLabel('日期', { exact: true }).fill(day(31))
  const weight = page.getByLabel('體重 kg')
  await expect(weight).toHaveValue('63.1')
  await weight.fill('63.5')
  await page.getByRole('button', { name: '更新這天的紀錄' }).tap()
  await expect(page.getByText('身體數據已儲存。')).toBeVisible()

  for (const [more, count] of [[10, 15], [10, 25], [7, 32]]) {
    await history.getByRole('button', { name: `再看 ${more} 筆` }).tap()
    await expect(dates).toHaveCount(count)
  }
  await expect(history.getByRole('button', { name: /再看/ })).toHaveCount(0)
  const oldest = history.getByRole('listitem').last()
  await expect(oldest).toContainText('63.5 kg')
  await oldest.getByRole('button', { name: `刪除 ${day(31)}` }).tap()
  await expect(dates).toHaveCount(31)
  await history.getByRole('button', { name: '收合' }).tap()
  await expect(dates).toHaveText(recent)
  await expect(history.getByRole('status')).toHaveText('顯示 5 / 31 筆')
  await expect(trend).toContainText('31 筆量測')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('體態依選定指標與期間判斷筆數，單點不畫圖，兩筆才比較，七筆才畫移動平均', async ({ page }) => {
  await seedTimeline(page, {
    bodyLogs: [{ date: day(0), weight: 64, waist: 73 }, { date: day(1), weight: 66 }, { date: day(56), waist: 76 }],
  })
  await navigate(page, '體態')
  const trend = page.getByRole('region', { name: '變化趨勢' })
  const chart = trend.getByRole('img', { name: '趨勢圖' })
  await expect(chart).toBeVisible()
  await expect(trend).toContainText('期間平均 65.0 kg')
  await expect(trend).toContainText('2 筆量測')
  await expect(chart.locator('polyline')).toHaveCount(0)
  await trend.getByRole('tab', { name: '腰圍' }).tap()
  await expect(trend).toContainText('期間平均 74.5 cm')
  await trend.getByRole('button', { name: '30 日', exact: true }).tap()
  await expect(trend).toContainText('腰圍只有 1 筆紀錄')
  await expect(chart).toHaveCount(0)
  await trend.getByRole('tab', { name: '體脂率' }).tap()
  await expect(trend).toContainText('這段期間沒有體脂率紀錄')
  await expect(chart).toHaveCount(0)
  await seedTimeline(page, { bodyLogs: weights(() => 65).slice(0, 7) })
  await navigate(page, '體態')
  await expect(trend).toContainText('7 筆量測')
  await expect(trend.getByText('7 日平均', { exact: true })).toBeVisible()
  await expect(chart.locator('polyline')).toHaveCount(1)
})

test('體態標示跨日量測，估算只用同日配對，體脂率目標與體重里程碑分開呈現', async ({ page }) => {
  await seedTimeline(page, {
    bodyLogs: [
      { date: '2025-12-14', weight: 63, bodyFat: 33, waist: 85 },
      { date: day(3), weight: 61.2, bodyFat: 32.7, waist: 82 },
      { date: day(0), weight: 59.2 },
    ],
    settings: [{
      id: 'main', kcalGoal: 1590, tdee: 1770, proteinGoal: 105, carbGoal: 180, fatGoal: 50,
      weeklyWorkoutGoal: 2, weeklyCardioMinutes: 60, goalType: 'bodyFat', targetBodyFat: 27,
      targetWeight: 55, phase: 'cut', planStartDate: '2026-01-01', planStartWeight: 63,
    }],
  })
  await navigate(page, '設定')
  await expect(page.getByText('目標體脂率 27%')).toBeVisible()
  await navigate(page, '體態')
  const hero = page.getByRole('region', { name: '最近一次測量' })
  await expect(hero.locator('.body-measures .stat-value')).toHaveText(['59.2 kg', '32.7 %', '82.0 cm'])
  await expect(hero.locator('time')).toHaveText([day(3), day(3)])
  await expect(hero.getByText(/估算採用 2026-02-27/)).toBeVisible()
  await expect(hero.locator('.body-composition .stat-value')).toHaveText(['20.0 kg', '41.2 kg'])
  await expect(hero.locator('.body-composition .num')).toHaveText(['-0.8 kg', '-1.0 kg'])
  await expect(hero.getByText(/脂肪量以同一天/)).toBeHidden()
  await hero.getByText(/查看估算說明/).tap()
  await expect(hero.getByText(/脂肪量以同一天/)).toBeVisible()
  const progress = page.getByRole('region', { name: '目標進度' })
  await expect(progress).toContainText('目標體脂率 27%')
  await expect(progress).toContainText('2026-02-27 測得 32.7%')
  await expect(progress.locator('.body-steps .stat-value')).toHaveText(['60.2 kg', '60.0 kg', '55.0 kg'])
  await expect(progress.locator('.milestones')).toBeHidden()
  await progress.getByText('查看全部里程碑').tap()
  await expect(progress.locator('.milestones li.next')).toContainText('60 kg')
  await expect(progress.locator('.milestones li.reached')).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('缺少近期體重時不標示里程碑已達成，單項量測不能湊出脂肪量', async ({ page }) => {
  await seedTimeline(page, {
    bodyLogs: [{ date: day(10), weight: 55 }, { date: day(0), bodyFat: 29 }],
    settings: [{
      id: 'main', kcalGoal: 1590, tdee: 1770, proteinGoal: 105, carbGoal: 180, fatGoal: 50,
      weeklyWorkoutGoal: 2, goalType: 'weight', targetBodyFat: 27,
      targetWeight: 55, phase: 'cut', planStartDate: '2026-01-01', planStartWeight: 63,
    }],
  })
  await navigate(page, '體態')
  const progress = page.getByRole('region', { name: '目標進度' })
  await expect(progress.locator('.body-steps .stat-value')).toHaveText(['待量測', '55.0 kg'])
  await expect(progress.getByText(/目標體脂率/)).toHaveCount(0)
  await expect(page.getByText('估計脂肪量')).toHaveCount(0)
  await progress.getByText('查看全部里程碑').tap()
  await expect(progress.locator('.milestones li.next, .milestones li.reached')).toHaveCount(0)
})

test('近期沒有量測時，舊紀錄不可觸發達標或轉為維持', async ({ page }) => {
  await loadTimeline(page, [{ date: '2026-01-15', weight: 59.9 }], 1800)
  const review = page.getByRole('region', { name: '每週回顧' })
  await expect(review).toContainText('近 7 天 0 筆')
  await expect(review).toContainText('最近量測 2026-01-15')
  await expect(review).not.toContainText('到達目標')
  await expect(review.getByRole('button', { name: '預覽維持階段的計畫' })).toHaveCount(0)
  await review.getByRole('button', { name: '記錄體重' }).click()
  await expect(page.getByLabel('日期')).toHaveValue(day(0))
  await expect(page.getByLabel('體重 kg', { exact: true })).toHaveValue('')
})

test('當週只取今天與前六天，達標轉維持前列出新基準，取消無副作用', async ({ page }) => {
  // 最近七日平均 60.0，昨天及更早六筆各 59.8，今天 61.2，前一週不列入。
  await loadTimeline(page, weights(ago => ago === 0 ? 61.2 : ago <= 6 ? 59.8 : 61.5), 1800)
  const before = await storedPlan(page)
  const review = page.getByRole('region', { name: '每週回顧' })
  await expect(review).toContainText('近 7 天 7 筆，平均 60.0 kg')
  const preview = review.getByRole('button', { name: '預覽維持階段的計畫' })
  await preview.click()
  await expect(review).toContainText('新階段從 2026-03-02 起算。起始體重 60.8 kg（近期平均），目標 60.8 kg')
  await review.getByRole('button', { name: '先不要' }).click()
  expect(await storedPlan(page)).toEqual(before)
  await preview.click()
  await review.getByRole('button', { name: '確認轉為維持' }).click()
  await expect(review).toContainText('維持階段的體重紀錄累積中')
  await expect(review).toContainText('近 7 天 1 筆，平均 61.2 kg')
  const after = await storedPlan(page)
  expect(after.settings).toMatchObject({ phase: 'maintain', planStartDate: day(0), planStartWeight: expect.closeTo(60.75, 5), targetWeight: 60.8 })
  expect(after.history).toMatchObject([...before.history, { date: day(0), startWeight: expect.closeTo(60.75, 5), targetWeight: 60.8, kind: 'new' }])
  await page.reload()
  await navigate(page, '體態')
  await expect(page.getByText('維持階段', { exact: true })).toBeVisible()
  await expect(page.getByText(/紀錄累積中/)).toBeVisible()
  await expect(page.getByText(/-1.2 kg/)).toHaveCount(0)
  await navigate(page, '飲食')
  await expect(page.locator('.goal-summary')).toContainText('0 / 2000 kcal')
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(page.locator('.goal-summary')).toContainText('1800 / 1800 kcal')
})

test('設定頁同階段微調保留原起點，切換階段只允許建立新起點', async ({ page }) => {
  // 近 14 天平均是 62 − 0.05 + 0.1 × 6.5 = 62.6。
  await loadTimeline(page, weights(ago => 62 + ago * 0.1 - 0.05), 1800)
  await navigate(page, '設定')
  const plan = page.getByRole('button', { name: '重新規劃目標' })
  await plan.click()
  await page.getByLabel('目標體重 kg').fill('59')
  const adjust = page.getByRole('button', { name: '調整目前計畫' })
  await adjust.click()
  await expect(page.getByText('目標 59.0 kg', { exact: true })).toBeVisible()
  expect((await storedPlan(page)).settings).toMatchObject({ planStartDate: '2026-01-01', planStartWeight: 68 })
  await plan.click()
  await page.getByRole('tab', { name: '維持體重' }).click()
  await expect(page.getByText(/新階段從 2026-03-02 起算。起始體重 62.6 kg/)).toBeVisible()
  await expect(adjust).toHaveCount(0)
  await page.getByRole('button', { name: '開始新階段' }).click()
  await expect(page.getByText('維持體重 62.6 kg', { exact: true })).toBeVisible()
  const after = await storedPlan(page)
  expect(after.settings).toMatchObject({ phase: 'maintain', planStartDate: day(0), planStartWeight: expect.closeTo(62.6, 5), targetWeight: 62.6 })
  expect(after.history.at(-1)).toMatchObject({ kind: 'new', date: day(0), startWeight: expect.closeTo(62.6, 5), targetWeight: 62.6 })
  await navigate(page, '首頁')
  await expect(page.getByRole('region', { name: '每週回顧' })).toContainText('維持階段的體重紀錄累積中')
})

for (const diff of [-400, -101, -100, 0, 100, 101]) {
  test(`體重持平時，依實際差額判斷攝取（${diff} kcal）`, async ({ page }) => {
    await loadTimeline(page, weights(() => 64), 1800 + diff)
    const review = page.getByRole('region', { name: '每週回顧' })
    if (Math.abs(diff) <= 100) {
      await expect(review).toContainText('攝取已經接近目標')
    } else {
      await expect(review).toContainText(`比目標${diff < 0 ? '少' : '多'} ${Math.abs(diff)} kcal`)
      await expect(review).not.toContainText('接近目標')
    }
    if (diff === -400) {
      await expect(review).toContainText('計入 7 天的飲食紀錄')
      await review.getByRole('button', { name: '前往能量分析' }).click()
      await expect(page.getByRole('tab', { name: '能量分析', selected: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: '每日能量消耗' })).toBeVisible()
    }
  })
}
