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
  await expect(page.getByRole('status').filter({ hasText: '已送出下載要求' })).toBeVisible()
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
  await expect(page.getByRole('button', { name: /測試外食/ })).toContainText('待補填')
  await expect(page.getByText('530 / 1800 kcal', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(page.getByRole('button', { name: /測試優格杯/ })).toBeVisible()
  await expect(page.getByText('120 / 1700 kcal', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /記完/ })).toHaveCount(0)
})

test('有紀錄的日期累積滿七天才提醒，匯入舊備份不計為本機匯出', async ({ page }) => {
  await navigate(page, '設定')
  const panel = page.getByRole('region', { name: '資料備份' })
  const stamp = panel.locator('.backup-stamp')
  await expect(stamp).toHaveCount(0)
  const saved = (days: number) => Buffer.from(JSON.stringify({
    ...backup, exportedAt: '2026-02-28T06:04:30.000Z', data: {
      ...data,
      bodyLogs: Array.from({ length: days }, (_, i) => ({
        date: new Date(Date.UTC(2026, 2, 2 - i)).toISOString().slice(0, 10), weight: 65,
      })),
    },
  }))
  await importFile(page, saved(6))
  await expect(stamp).toHaveCount(0)
  await importFile(page, saved(7))
  await expect(stamp).toContainText('已累積 7 天紀錄')
  await expect(panel).not.toContainText(/尚無匯出紀錄|上次匯出/)
  const file = await exportFile(page)
  const previous = '上次匯出 2026-03-02 12:00'
  await expect(stamp).toHaveText(previous)
  await page.clock.setFixedTime(new Date('2026-03-03T15:37:00+08:00'))
  await importFile(page, file.buffer)
  await page.reload()
  await navigate(page, '設定')
  await expect(stamp).toHaveText(previous)
  await expect(panel.getByText('建議匯出備份', { exact: false })).toHaveCount(0)
})

test('自動下載沒有反應時，導覽列上方仍可直接下載並還原同一份 JSON', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await navigate(page, '設定')
  const panel = page.getByRole('region', { name: '資料備份' })
  const link = panel.getByRole('link', { name: '下載 fitness-backup-2026-03-02.json' })
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined })
    // 模擬瀏覽器忽略程式觸發的下載，保留使用者實際點選連結的能力。
    HTMLAnchorElement.prototype.click = () => {}
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
  })
  await panel.getByRole('button', { name: '匯出 JSON' }).tap()
  await expect(panel.getByRole('status')).toContainText('請點下方連結下載')
  await expect(panel.locator('.backup-stamp')).toHaveCount(0)
  async function checkVisible() {
    await expect(link).toBeInViewport({ ratio: 1 })
    const top = await page.getByRole('navigation').evaluate(el => el.getBoundingClientRect().top)
    expect(await link.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(top)
    expect(await panel.getByRole('status').evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(top)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await checkVisible()
  const pending = page.waitForEvent('download')
  await link.tap()
  const download = await pending
  expect(download.suggestedFilename()).toBe('fitness-backup-2026-03-02.json')
  const buffer = await readFile(await download.path())
  expect(JSON.parse(buffer.toString()).app).toBe(backup.app)
  await expect(panel.locator('.backup-stamp')).toContainText('上次匯出 2026-03-02 12:00')
  await checkVisible()
  await importFile(page, buffer)
  await expect(link).toHaveCount(0)
})

test('取消分享、匯出失敗不重設上次成功匯出的時間', async ({ page }) => {
  await navigate(page, '設定')
  await exportFile(page)
  const panel = page.getByRole('region', { name: '資料備份' })
  const stamp = panel.locator('.backup-stamp')
  const action = panel.getByRole('button', { name: '匯出 JSON' })
  await page.clock.setFixedTime(new Date('2026-03-03T19:30:00+08:00'))
  // 用模擬分享工具回傳取消、失敗、成功，測試不傳送檔案。
  await page.evaluate(() => {
    let attempts = 0
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => {
      attempts++
      if (attempts === 1) throw new DOMException('取消分享', 'AbortError')
      if (attempts === 2) throw new DOMException('無法分享', 'NotAllowedError')
    } })
  })
  await action.tap()
  await expect(panel.getByRole('status')).toContainText('已取消匯出')
  await expect(stamp).toHaveText('上次匯出 2026-03-02 12:00')
  await action.tap()
  await expect(panel.getByRole('status')).toContainText('分享未完成')
  await expect(stamp).toHaveText('上次匯出 2026-03-02 12:00')
  const retry = panel.getByRole('link', { name: '下載 fitness-backup-2026-03-03.json' })
  const pending = page.waitForEvent('download')
  await retry.tap()
  const download = await pending
  const contents = await readFile(await download.path(), 'utf8')
  expect(JSON.parse(contents).app).toBe(backup.app)
  await expect(stamp).toHaveText('上次匯出 2026-03-03 19:30')
  await page.clock.setFixedTime(new Date('2026-03-03T19:31:00+08:00'))
  await action.tap()
  await expect(stamp).toHaveText('上次匯出 2026-03-03 19:31')
  await expect(panel.getByRole('status')).toContainText('請確認檔案已存好')
})

test('體態重組計畫與延後評估的日期可備份還原，無效日期在覆蓋前擋下', async ({ page }) => {
  const recomp = structuredClone(backup) as { data: Record<string, unknown[]> }
  recomp.data.settings = [{ id: 'main', ...plan, phase: 'recomp', goalType: 'bodyFat', calDeferUntil: '2026-03-16' }]
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify(recomp)))
  const saved = await exportFile(page)
  expect(saved.data.settings).toEqual(recomp.data.settings)
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  expect((await exportFile(page)).data.settings).toEqual(data.settings)
  await importFile(page, saved.buffer)
  await checkRejected(page, recomp.data as unknown as typeof data, [
    [{ ...backup, data: { ...recomp.data, settings: [{ ...recomp.data.settings[0] as object, calDeferUntil: '2026-13-40' }] } }, /設定/],
  ])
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

async function checkRejected(page: Page, before: object, cases: [unknown, RegExp][]) {
  const prompts: string[] = []
  page.on('dialog', async d => { prompts.push(d.message()); await d.dismiss() })
  expect(await readTables(page)).toEqual(before)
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
  expect((await exportFile(page)).data).toEqual(before)
}

test('空殼、缺表、無效欄位和關聯錯誤都在覆蓋前指出，原 12 表不變', async ({ page }) => {
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  await checkRejected(page, data, [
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
  ])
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

const breakfast = { choice: { yogurt: 43 }, skipped: { date: today, keys: { yogurt: true } } }

test('第三版備份的早餐偏好與相鄰 AI 紀錄保留原樣，不推測分組', async ({ page }) => {
  const legacy = {
    ...data, mealLogs: [...data.mealLogs,
      { id: 51, date: today, meal: 'dinner', name: '紅茶 200g', source: 'ai', kcal: 0, protein: 0, carbs: 0, fat: 0 },
      { id: 52, date: today, meal: 'dinner', name: '鮮奶 150g', source: 'ai', kcal: 96, detail: '依杯型估算' },
    ],
  }
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify({ ...backup, version: 3, data: legacy, breakfast })))
  const saved = await exportFile(page)
  expect(saved.data).toEqual(legacy)
  expect(JSON.parse(saved.buffer.toString()).breakfast).toEqual(breakfast)
  await navigate(page, '飲食')
  await expect(page.getByRole('button', { name: /紅茶 200g/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /鮮奶 150g/ })).toBeVisible()
})

const dish = { date: today, meal: 'dinner', dishId: 'tea', dishName: '鮮奶紅茶', source: 'ai' }
const diary = {
  ...data,
  mealLogs: [...data.mealLogs,
    { ...dish, id: 51, name: '紅茶', grams: 200, kcal: 0, protein: 0, carbs: 0, fat: 0 },
    { ...dish, id: 52, name: '鮮奶', grams: 150.5, kcal: 96.32, detail: '依杯型估算' },
  ],
  dayMarks: [
    { date: '2026-02-28', skippedMeals: ['breakfast'] },
    { date: yesterday, dietDone: true, skippedMeals: ['lunch', 'dinner'] },
    { date: today, skippedMeals: ['breakfast', 'snack'] },
  ],
}
const dishFile = { ...backup, version: 4, data: diary, breakfast }

test('備份重開後保留整道餐點、食材精度、估算依據和只有未食用標記的日期', async ({ page }) => {
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify(dishFile)))
  const saved = await exportFile(page)
  expect(JSON.parse(saved.buffer.toString())).toMatchObject(dishFile)
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  expect(await readTables(page)).toEqual(data)
  await importFile(page, saved.buffer)
  await page.reload()
  expect(await readTables(page)).toEqual(diary)
  await navigate(page, '飲食')
  await expect(page.locator('.goal-summary')).toContainText('626 / 1800 kcal')
  await expect(page.getByRole('button', { name: /鮮奶紅茶/ })).toContainText('96 kcal')
  await expect(page.getByRole('button', { name: /未食用|略過固定早餐/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新增早餐' })).toBeEnabled()
  await page.locator('.dish-summary').filter({ hasText: '鮮奶紅茶' }).tap()
  await page.getByRole('button', { name: '更多操作 鮮奶紅茶' }).tap()
  await expect(page.getByRole('button', { name: '重新匯入這道' })).toBeVisible()
  await expect(page.getByRole('button', { name: /重新匯入本批/ })).toHaveCount(0)
})

test('新舊 AI 餐點同餐時，來回備份保留醬料與批次，只取代有批次的兩道', async ({ page }) => {
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify(dishFile)))
  await navigate(page, '飲食')
  await page.getByRole('button', { name: '新增晚餐' }).tap()
  const dishes = [
    { name: '涼麵', items: [
      { name: '麵條', kcal: 180, protein: 6, carbs: 39, fat: 0 },
      { name: '芝麻醬', kind: 'sauce', kcal: 70, protein: 2, carbs: 2, fat: 6 },
    ] },
    { name: '配菜', items: [{ name: '菠菜', kcal: 30, protein: 2, carbs: 3, fat: 1 }] },
  ]
  await page.getByLabel('AI 的回覆').fill(JSON.stringify({ dishes }))
  await page.getByRole('button', { name: '加入晚餐（2 道）' }).tap()
  await expect(page.locator('.goal-summary')).toContainText('906 / 1800 kcal')
  await navigate(page, '設定')
  const saved = await exportFile(page)
  const logs = saved.data.mealLogs.slice(-3)
  expect(logs[0].importId).toBeTruthy()
  expect(logs[1]).toMatchObject({ name: '芝麻醬', kind: 'sauce', importId: logs[0].importId })
  expect(logs[2].importId).toEqual(logs[0].importId)
  await importFile(page, Buffer.from(JSON.stringify(backup)))
  await importFile(page, saved.buffer)
  await page.reload()
  expect(await readTables(page)).toEqual(saved.data)
  await navigate(page, '飲食')
  await page.locator('.dish-summary').filter({ hasText: '涼麵' }).tap()
  await page.getByRole('button', { name: '更多操作 涼麵' }).tap()
  await page.getByRole('button', { name: '重新匯入本批（2 道）' }).tap()
  await expect(page.locator('.ai-replace')).not.toContainText('鮮奶紅茶')
  await page.getByLabel('AI 的回覆').fill(JSON.stringify({ dishes: [dishes[0]] }))
  await page.getByRole('button', { name: '確認取代' }).tap()
  await expect(page.locator('.goal-summary')).toContainText('876 / 1800 kcal')
  await expect(page.locator('.dish-summary').filter({ hasText: '鮮奶紅茶' })).toContainText('96 kcal')
})

test('舊備份標過未食用的餐次可直接補記，再次備份不會與實際紀錄衝突', async ({ page }) => {
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify(dishFile)))
  await navigate(page, '飲食')
  await page.getByRole('button', { name: '新增早餐' }).tap()
  await page.getByRole('button', { name: '手動輸入' }).tap()
  await page.getByLabel('名稱', { exact: true }).fill('豆漿')
  await page.getByLabel(/熱量 kcal/).fill('150')
  await page.getByRole('button', { name: '加入早餐', exact: true }).tap()
  await expect(page.locator('.goal-summary')).toContainText('776 / 1800 kcal')
  await navigate(page, '設定')
  const updated = await exportFile(page)
  expect(updated.data.dayMarks).toEqual([...diary.dayMarks.slice(0, 2), { date: today, skippedMeals: ['snack'] }])
  await importFile(page, updated.buffer)
  expect(await readTables(page)).toEqual(updated.data)
})

test('備份的餐點欄位或未食用餐次衝突時，不覆蓋原來的餐點和確認狀態', async ({ page }) => {
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify(dishFile)))
  const changeItem = (patch: object) => ({ mealLogs: diary.mealLogs.map(r => r.id === 51 ? { ...r, ...patch } : r) })
  const cases: [object, RegExp][] = [
    [changeItem({ dishName: '另一個名稱' }), /餐點名稱不一致/],
    [changeItem({ dishId: undefined }), /缺少餐點識別碼/],
    [changeItem({ grams: -1 }), /用量/],
    [{ dayMarks: [{ date: today }] }, /缺少確認狀態/],
    [{ dayMarks: [{ date: today, skippedMeals: ['snack', 'snack'] }] }, /未食用餐次/],
    [{ dayMarks: [{ date: today, skippedMeals: ['brunch'] }] }, /未食用餐次/],
    [{ dayMarks: [{ date: today, skippedMeals: ['dinner'] }] }, /未食用餐次已有飲食紀錄/],
  ]
  await checkRejected(page, diary, cases.map(([patch, problem]) => [{ ...dishFile, data: { ...diary, ...patch } }, problem]))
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

test('換機還原舊早餐仍保留已吃的優格與偏好，隔天只預排飲品', async ({ page, browser }) => {
  await navigate(page, '設定')
  const original = await exportFile(page)
  expect(original.data.breakfastOptions).toEqual([])
  expect(original.data.foods).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: '水煮蛋' }),
    expect.objectContaining({ name: '無糖希臘優格（脫脂）' }),
    expect.objectContaining({ name: '香蕉' }),
  ]))
  const legacy = JSON.parse(original.buffer.toString())
  const banana = legacy.data.foods.find((food: { name: string }) => food.name === '香蕉')
  legacy.data.breakfastOptions = [{ id: 43, group: 'fruit', foodId: banana.id, grams: 100, name: '香蕉 1 根' }]
  legacy.breakfast = { choice: { fruit: 43 }, skipped: { date: today, keys: { drink: true, egg: true, fruit: true } } }
  legacy.data.mealLogs = [{
    id: 44, date: today, meal: 'breakfast', name: '無糖希臘優格 100g', slot: 'yogurt',
    kcal: 59, protein: 10.3, carbs: 3.6, fat: 0.4,
  }]
  const other = await browser.newContext({ timezoneId: 'Asia/Taipei', viewport: page.viewportSize() })
  try {
    const dest = await other.newPage()
    await dest.clock.setFixedTime(new Date('2026-03-02T12:00:00+08:00'))
    await dest.goto(page.url())
    await navigate(dest, '設定')
    await importFile(dest, Buffer.from(JSON.stringify(legacy)))
    const saved = await exportFile(dest)
    expect(saved.data).toEqual(legacy.data)
    expect(JSON.parse(saved.buffer.toString()).breakfast).toEqual(legacy.breakfast)
    await dest.reload()
    await expect(dest.getByRole('region', { name: '今日營養' })).toContainText('今日剩餘 1441 kcal')
    const recorded = dest.getByRole('button', { name: /今日早餐已記錄/ })
    await expect(recorded).toHaveAttribute('aria-expanded', 'false')
    await recorded.click()
    await expect(dest.getByRole('checkbox', { name: /五穀飲品/ })).not.toBeChecked()
    await expect(dest.getByRole('button', { name: '記錄早餐飲品' })).toHaveCount(0)
    await navigate(dest, '飲食')
    await expect(dest.getByRole('region', { name: '今日剩餘' })).toContainText('1441 kcal')
    await expect(dest.locator('.goal-summary')).toContainText('59 / 1500 kcal')
    await dest.clock.setFixedTime(new Date('2026-03-03T12:00:00+08:00'))
    await dest.reload()
    await expect(dest.getByRole('checkbox', { name: /五穀飲品/ })).toBeChecked()
    await expect(dest.locator('#breakfast-card').getByRole('checkbox')).toHaveCount(1)
    await expect(dest.getByLabel('水果選項')).toHaveCount(0)
    await expect(dest.getByRole('region', { name: '今日營養' })).toContainText('今日剩餘 1500 kcal')
  } finally {
    await other.close()
  }
})

test('舊搭配食材可刪除，食譜用料仍受保護，重新匯出還原不改寫早餐歷史', async ({ page }) => {
  const fruit = { id: 60, name: '測試水果', kcal: 65, protein: 1, carbs: 14, fat: 1 }
  const history = { id: 61, date: yesterday, meal: 'breakfast', name: fruit.name, slot: 'fruit', kcal: 65 }
  const legacy = {
    ...data,
    foods: [...data.foods, fruit],
    breakfastOptions: [...data.breakfastOptions, { id: 62, group: 'fruit', foodId: fruit.id, grams: 100, name: '測試水果一份' }],
    mealLogs: [...data.mealLogs, history],
  }
  await navigate(page, '設定')
  await importFile(page, Buffer.from(JSON.stringify({
    ...backup, version: 4, data: legacy, breakfast: { ...breakfast, choice: { yogurt: 43, fruit: 62 } },
  })))
  await navigate(page, '飲食')
  await page.getByRole('tab', { name: '我的食譜' }).tap()
  await page.getByRole('button', { name: '管理食材' }).tap()
  const remove = page.getByRole('button', { name: '刪除這筆食材' })
  await page.getByRole('button', { name: '編輯測試優格' }).tap()
  const blocked = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss()
    expect(dialog.type()).toBe('alert')
    expect(dialog.message()).toContain('1 份食譜')
  })
  await Promise.all([blocked, remove.tap()])
  const row = page.getByRole('button', { name: '編輯測試水果' })
  await expect(row).not.toContainText('早餐選項')
  await row.tap()
  const confirmed = page.waitForEvent('dialog').then(async dialog => {
    await dialog.accept()
    expect(dialog.type()).toBe('confirm')
  })
  await Promise.all([confirmed, remove.tap()])
  await expect(page.getByText('已刪除「測試水果」。')).toBeVisible()
  await navigate(page, '設定')
  const saved = await exportFile(page)
  expect(saved.data).toEqual({ ...data, mealLogs: legacy.mealLogs })
  expect(JSON.parse(saved.buffer.toString()).breakfast).toEqual(breakfast)
  await importFile(page, saved.buffer)
  expect((await exportFile(page)).data.mealLogs).toEqual(legacy.mealLogs)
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
