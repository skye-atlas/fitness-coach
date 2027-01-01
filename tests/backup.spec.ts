import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, navigate, test } from './fixtures'

const yesterday = '2026-03-01'
const today = '2026-03-02'
const plan = {
  kcalGoal: 1800, proteinGoal: 115, carbGoal: 200, fatGoal: 60,
  tdee: 2100, targetBodyFat: 26, weeklyWorkoutGoal: 3,
}

// 每個資料表都放入可辨識的紀錄，並保留未填營養素和明確填 0 的差異。
const data = {
  foods: [{ id: 41, name: '測試優格', kcal: 80, protein: 10, carbs: 10, fat: 0 }],
  recipes: [{ id: 42, name: '測試優格杯', items: [{ foodId: 41, grams: 150 }] }],
  mealPlans: [{ dayOfMonth: 1, recipeId: 42 }],
  breakfastOptions: [{ id: 43, group: 'yogurt', foodId: 41, grams: 100, name: '測試優格一份' }],
  mealLogs: [
    { id: 44, date: yesterday, meal: 'breakfast', name: '測試優格杯', recipeId: 42, kcal: 120, protein: 15, carbs: 15, fat: 0 },
    { id: 45, date: today, meal: 'lunch', name: '測試外食', kcal: 530 },
  ],
  bodyLogs: [{ date: yesterday, weight: 65.4, waist: 78.5 }],
  exercises: [{ id: 46, name: '測試深蹲', muscle: '股四頭肌' }],
  sessions: [{ id: 47, date: yesterday, finished: true, sets: [{ exerciseId: 46, weight: 32.5, reps: 8 }] }],
  cardioLogs: [{ id: 48, date: yesterday, activity: 'walk', minutes: 35 }],
  settings: [{ id: 'main', ...plan }],
  goalHistory: [
    { id: 49, date: yesterday, ...plan, kcalGoal: 1700, carbGoal: 175, startWeight: 65.4, targetWeight: 62, source: 'plan' },
    { id: 50, date: today, ...plan, startWeight: 65.4, targetWeight: 62, source: 'manual', kind: 'adjust' },
  ],
  dayMarks: [{ date: yesterday, dietDone: true }],
}
const backup = { app: 'fitness-coach', version: 2, data }

async function exportFile(page: Page) {
  // 即使模擬觸控裝置也走檔案下載，避免叫出作業系統的分享面板。
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined })
  })
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '匯出 JSON' }).click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('fitness-backup-2026-03-02.json')
  await expect(page.getByText('已匯出備份檔。')).toBeVisible()
  const buffer = await readFile(await download.path())
  const parsed = JSON.parse(buffer.toString())
  expect(parsed.app).toBe(backup.app)
  expect(parsed.version).toBeGreaterThanOrEqual(2)
  return { buffer, data: parsed.data }
}

async function importFile(page: Page, buffer: Buffer, success = true) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '從備份匯入' }).click()
  const file = await chooser
  const confirm = page.waitForEvent('dialog').then(async dialog => {
    await dialog.accept()
    expect(dialog.type()).toBe('confirm')
    expect(dialog.message()).toContain('覆蓋目前所有資料')
  })
  await Promise.all([confirm, file.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer })])
  await expect(page.getByText(success ? '匯入完成。' : /^匯入失敗/)).toBeVisible()
}

test('匯出的備份可還原全部資料，重開後日誌沿用各日目標及確認狀態', async ({ page }) => {
  await navigate(page, '設定')
  const initial = await exportFile(page)
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  const saved = await exportFile(page)
  expect(saved.data).toEqual(data)

  // 先回到空白紀錄，排除只讀到原資料而誤判還原成功。
  await importFile(page, initial.buffer)
  expect((await exportFile(page)).data.mealLogs).toEqual([])
  await importFile(page, saved.buffer)
  await page.reload()
  await navigate(page, '設定')
  expect((await exportFile(page)).data).toEqual(data)

  await navigate(page, '飲食')
  await expect(page.getByRole('button', { name: '編輯 測試外食' })).toContainText('待補填')
  await expect(page.getByText('530 / 1800 kcal', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(page.getByRole('button', { name: '編輯 測試優格杯' })).toBeVisible()
  await expect(page.getByText('120 / 1700 kcal', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /這天已記完/, pressed: true })).toBeVisible()
})

test('匯入過程中寫入失敗，先前的紀錄與目標歷史完整保留', async ({ page }) => {
  await navigate(page, '設定')
  const initial = await exportFile(page)
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  // 備份本身合法。在寫入最後一張表時模擬儲存失敗，驗證前面已清除的表也會回復。
  await page.evaluate(() => {
    const clear = IDBObjectStore.prototype.clear
    IDBObjectStore.prototype.clear = function () {
      if (this.name === 'dayMarks') {
        IDBObjectStore.prototype.clear = clear
        throw new DOMException('測試寫入失敗', 'QuotaExceededError')
      }
      return clear.call(this)
    }
  })
  await importFile(page, initial.buffer, false)
  expect((await exportFile(page)).data).toEqual(data)
})

// 每次拒絕匯入都直接核對資料庫，避免同一頁密集下載多個檔案。
async function readTables(page: Page) {
  return page.evaluate(() => new Promise<Record<string, unknown[]>>((resolve, reject) => {
    const request = indexedDB.open('fitness-coach')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const names = Array.from(db.objectStoreNames)
      const tx = db.transaction(names, 'readonly')
      const tables: Record<string, unknown[]> = {}
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve(tables)
      for (const name of names) {
        const rows = tx.objectStore(name).getAll()
        rows.onsuccess = () => { tables[name] = rows.result }
      }
      db.close()
    }
  }))
}

test('空殼、缺表、無效欄位和關聯錯誤都在覆蓋前指出，原 12 表不變', async ({ page }) => {
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  const prompts: string[] = []
  page.on('dialog', async d => { prompts.push(d.message()); await d.dismiss() })
  const cases: [unknown, RegExp][] = [
    [{ ...backup, data: {} }, /食材/],
    [{ ...backup, data: { ...data, mealLogs: undefined } }, /飲食紀錄/],
    [{ ...backup, data: { ...data, settings: [{ ...data.settings[0], activity: 'unknown' }] } }, /活動量/],
    [{ ...backup, data: { ...data, settings: [] } }, /設定/],
    [{ ...backup, data: { ...data, recipes: [{ ...data.recipes[0], items: [{ foodId: 99, grams: 50 }] }] } }, /食材/],
    [{ ...backup, data: { ...data, goalHistory: [data.goalHistory[0], data.goalHistory[0]] } }, /重複/],
    [{ ...backup, data: { ...data, dayMarks: [{ dietDone: true }] } }, /日期/],
    [{ ...backup, data: { ...data, dayMarks: [{ date: '2026-02-30', dietDone: true }] } }, /日期/],
    [{ ...backup, data: { ...data, dayMarks: [{ date: '2026-03-03', dietDone: true }] } }, /飲食確認.*日期晚於今天/],
    [{ ...backup, data: { ...data, mealLogs: [{ ...data.mealLogs[0], date: '2026-03-03' }] } }, /飲食紀錄.*日期晚於今天/],
    [{ ...backup, data: { ...data, mealLogs: [] } }, /飲食紀錄/],
    [{ ...backup, version: 999 }, /版本/],
  ]
  const before = await readTables(page)
  expect(before).toEqual(data)
  for (const [i, [file, problem]] of cases.entries()) {
    await test.step(`異常備份 ${i + 1}，預期提示 ${problem.source}`, async () => {
      const input = page.locator('input[type=file]')
      await input.setInputFiles({
        name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
      })
      await expect(input).toBeEnabled()
      await expect(page.getByText(/^匯入失敗/)).toContainText(problem)
      expect(prompts).toEqual([])
      expect(await readTables(page)).toEqual(before)
    })
  }
  expect((await exportFile(page)).data).toEqual(data)
})

test('第一版備份可缺後來新增的歷史和確認表，舊版未填營養素仍為未知', async ({ page }) => {
  await navigate(page, '設定')
  const legacy = {
    ...data, goalHistory: undefined, dayMarks: undefined,
    mealLogs: [{ ...data.mealLogs[1], protein: 0, carbs: 0, fat: 0 }],
  }
  await importFile(page, Buffer.from(JSON.stringify({ app: backup.app, version: 1, data: legacy })))
  expect((await exportFile(page)).data).toEqual({ ...data, goalHistory: [], dayMarks: [], mealLogs: [data.mealLogs[1]] })
})

test('舊版已寫入不支援的活動量時，仍能從設定匯入有效檔復原', async ({ page }) => {
  await page.evaluate(settings => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('fitness-coach')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('settings', 'readwrite')
      tx.objectStore('settings').put({ ...settings, activity: 'unknown' })
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), data.settings[0])
  await page.reload()
  await navigate(page, '設定')
  await expect(page.getByRole('alert')).toContainText('活動量')
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  await expect(page.getByRole('heading', { name: '個人資料' })).toBeVisible()
  expect((await exportFile(page)).data).toEqual(data)
})

test('取消匯入或早餐偏好寫入失敗時，保留全部資料與草稿，成功後才清除草稿', async ({ page }) => {
  await navigate(page, '設定')
  const initial = await exportFile(page)
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  await page.evaluate(() => {
    localStorage.setItem('breakfast-choice', '{"yogurt":43}')
    localStorage.setItem('breakfast-skip', '{"date":"2026-03-02","keys":{"yogurt":true}}')
    sessionStorage.setItem('fitness:meal-draft:test', '{}')
    sessionStorage.setItem('cardio-draft', '{}')
  })
  const state = () => page.evaluate(() => [
    localStorage.getItem('breakfast-choice'), localStorage.getItem('breakfast-skip'),
    sessionStorage.getItem('fitness:meal-draft:test'), sessionStorage.getItem('cardio-draft'),
  ])
  const before = await state()
  page.once('dialog', dialog => dialog.dismiss())
  await page.locator('input[type=file]').setInputFiles({ name: 'cancel.json', mimeType: 'application/json', buffer: initial.buffer })
  await expect(page.getByText(/已取消匯入/)).toBeVisible()
  expect(await state()).toEqual(before)
  expect((await exportFile(page)).data).toEqual(data)
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'breakfast-skip') {
        Storage.prototype.setItem = setItem
        throw new DOMException('儲存空間不足', 'QuotaExceededError')
      }
      setItem.call(this, key, value)
    }
  })
  await importFile(page, initial.buffer, false)
  expect(await state()).toEqual(before)
  expect((await exportFile(page)).data).toEqual(data)
  await importFile(page, initial.buffer)
  expect((await state()).slice(2)).toEqual([null, null])
  expect((await exportFile(page)).data).toEqual(initial.data)
})

test('換機還原同日早餐只扣已吃的優格，隔天保留偏好並重設排除項目', async ({ page, browser }) => {
  await page.getByLabel('水果選項').selectOption({ label: '香蕉 1 根' })
  await page.getByRole('checkbox', { name: /五穀飲品/ }).uncheck()
  await page.getByRole('checkbox', { name: '今天有吃蛋製品' }).uncheck()
  await page.getByRole('checkbox', { name: '今天有吃水果' }).uncheck()
  await page.getByRole('button', { name: /我吃了，記錄早餐（1 項）/ }).tap()
  await expect(page.getByRole('button', { name: /今日早餐已記錄/ })).toHaveAttribute('aria-expanded', 'false')
  await navigate(page, '設定')
  const original = await exportFile(page)
  const other = await browser.newContext({ timezoneId: 'Asia/Taipei', viewport: page.viewportSize() })
  try {
    const dest = await other.newPage()
    await dest.clock.setFixedTime(new Date('2026-03-02T12:00:00+08:00'))
    await dest.goto(page.url())
    await navigate(dest, '設定')
    await importFile(dest, original.buffer)
    await dest.reload()
    const budget = dest.getByRole('region', { name: '餐次分配' })
    await expect(dest.getByRole('region', { name: '今日營養' })).toContainText('今日剩餘 1441 kcal')
    await expect(dest.getByRole('button', { name: /今日早餐已記錄/ })).toHaveAttribute('aria-expanded', 'false')
    await navigate(dest, '飲食')
    await expect(budget).toContainText('1441 kcal')
    await budget.getByRole('button', { name: '查看餐次分配' }).click()
    await expect(budget.getByText('納入預定早餐試算')).toHaveCount(0)
    await expect(dest.locator('.goal-summary')).toContainText('59 / 1500 kcal')
    await dest.clock.setFixedTime(new Date('2026-03-03T12:00:00+08:00'))
    await dest.reload()
    await expect(dest.getByRole('checkbox', { name: '今天有吃水果' })).toBeChecked()
    await expect(dest.getByLabel('水果選項').locator('option:checked')).toHaveText('香蕉 1 根')
  } finally {
    await other.close()
  }
})

test('進階設定不接受不合理天數、熱量、負營養素或體脂比例，無效數值不寫歷史', async ({ page }) => {
  await navigate(page, '設定')
  const original = await exportFile(page)
  await page.getByText('進階設定：手動調整數值').click()
  for (const [label, value] of [
    ['每週重訓目標 天', '9'], ['每週重訓目標 天', '1.5'], ['每日熱量目標 kcal', '0'],
    ['蛋白質目標 g', '-1'], ['每日消耗（TDEE）kcal', '-100'], ['目標體脂率 %', '125'],
  ]) {
    const input = page.getByLabel(label, { exact: true })
    await input.fill(value)
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('button', { name: '儲存', exact: true })).toBeDisabled()
    await page.getByRole('button', { name: '還原', exact: true }).click()
  }
  expect((await exportFile(page)).data).toEqual(original.data)
})
