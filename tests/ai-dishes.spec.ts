import type { Page } from '@playwright/test'
import { expect, navigate, test } from './fixtures'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const reply = (page: Page) => page.getByLabel('AI 的回覆')
const dishAt = (page: Page, n = 1) => page.getByRole('region', { name: `第 ${n} 道餐點` })
const toggle = (page: Page, n = 1) => dishAt(page, n).locator('.ai-dish-toggle')
const cells = (page: Page, label: string) => page.getByRole('region', { name: '加入這份餐點後' })
  .getByRole('row').filter({ hasText: label }).getByRole('cell')

async function compare(page: Page) {
  await page.getByText('查看完整營養比較', { exact: true }).tap()
  await expect(page.getByRole('table', { name: '完整營養比較' })).toBeVisible()
}

async function openImport(page: Page, resume = false) {
  await navigate(page, '飲食')
  await button(page, resume ? '繼續編輯晚餐草稿' : '新增晚餐').tap()
  await expect(page.getByRole('heading', { name: '新增晚餐' })).toBeVisible()
}

test('複製提示詞成功、被拒與重試都不改變貼上框或下方操作位置', async ({ page }, info) => {
  await page.setViewportSize(info.project.name === 'compact' ? { width: 320, height: 568 } : { width: 528, height: 734 })
  await openImport(page)
  await page.evaluate(() => {
    let attempts = 0
    let clipboard = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => {
        if (++attempts === 2) throw new DOMException('Denied', 'NotAllowedError')
        clipboard = text
      },
      readText: async () => clipboard,
    } })
    document.execCommand = () => false
  })
  const copy = button(page, '複製 AI 提示詞')
  const layout = () => page.locator('.add-meal-card, .ai-paste, .ai-help, .entry-other').evaluateAll(elements =>
    elements.map(el => el.getBoundingClientRect().toJSON()))
  const initial = await layout()
  expect(initial).toHaveLength(4)
  const status = page.locator('.ai-help').getByRole('status')
  for (const result of ['已複製', '手動複製', '已複製']) {
    await copy.tap()
    await expect(status).toContainText(result)
    await expect(status).toBeInViewport({ ratio: 1 })
    expect(await layout()).toEqual(initial)
    await expect(reply(page)).toHaveValue('')
  }
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.getByLabel('提示詞內容').inputValue())
  await expect(status).toBeEmpty()
  expect(await layout()).toEqual(initial)
})

test('剪貼簿被拒時保留手動貼上的入口，重試成功只預覽，不自動寫入', async ({ page }) => {
  await openImport(page)
  // 隔離測試內容，不讀寫裝置本身的剪貼簿。
  await page.evaluate(() => {
    let calls = 0
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: async () => {
        if (!calls++) throw new DOMException('Denied', 'NotAllowedError')
        return JSON.stringify({ dishes: [{ name: '飯糰', items: [{ name: '測試飯糰', kcal: 220 }] }] })
      },
    } })
  })
  const paste = button(page, '從剪貼簿貼上 AI 回覆')
  const initial = await reply(page).boundingBox()
  await paste.tap()
  await expect(page.getByText(/無法讀取剪貼簿/)).toBeVisible()
  expect(await reply(page).boundingBox()).toEqual(initial)
  await expect(reply(page)).toBeEditable()
  await paste.tap()
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle(page)).toContainText('220 kcal')
  await expect(page.getByText(/無法讀取剪貼簿/)).toHaveCount(0)
  await button(page, '返回日誌').tap()
  await expect(page.locator('.goal-summary')).toContainText('0 / 1500')
  await expect(page.locator('.dish-summary')).toHaveCount(0)
})

test('湯汁和醬料隨整道料理換算，草稿重開、日誌與首頁相符', async ({ page }) => {
  await openImport(page)
  await page.getByText('使用說明與提示詞', { exact: true }).tap()
  await expect(page.getByLabel('提示詞內容')).toHaveValue(/主食、小菜、飲料分開[\s\S]*"dishes"[\s\S]*"items"/)
  await expect(page.getByLabel('提示詞內容')).toHaveValue(/實際食用份量.*所有食材/)
  await expect(page.getByLabel('提示詞內容')).not.toHaveValue(/needsSharingCheck|共食|人數|喝了多少湯汁|用了多少醬料/)
  await page.getByText('使用說明與提示詞', { exact: true }).tap()
  await expect(button(page, '從剪貼簿貼上 AI 回覆')).toBeVisible()
  const data = { dishes: [
    { name: '麵疙瘩湯', kcal: 999, items: [
      { name: '手工麵疙瘩', grams: 240, kcal: 400, protein: 16, carbs: 66, fat: 8, kind: 'main', note: '依碗的深度估算' },
      { name: '濃湯', grams: 300, kcal: 60, kind: 'soup' },
      { name: '調味料', grams: 40, kcal: 80, protein: 2, carbs: 18, fat: 0, kind: 'sauce' },
    ] },
    { name: '奶茶', items: [{ name: '鮮奶茶', grams: 200, kcal: 100, protein: 4, carbs: 21, fat: 0 }] },
  ] }
  await reply(page).fill('說明\n```json\n' + JSON.stringify(data) + '\n```')
  await expect(page.locator('.meal-preview table')).toBeHidden()
  await expect(page.locator('.meal-preview-summary dd')).toHaveText(['已知 22 g', '已知 105 g', '已知 8 g'])
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['0', '640', '640'])
  await expect(cells(page, '蛋白質')).toHaveText(['0', '已知 22', '已知 22'])
  await expect(page.locator('.meal-preview')).toContainText('蛋白質 1 項待補')
  const dish = dishAt(page)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle(page, 2)).toHaveAttribute('aria-expanded', 'false')
  await toggle(page).tap()
  await expect(dish.getByRole('checkbox')).toHaveCount(0)
  await expect(dish.getByRole('combobox')).toHaveCount(0)
  await expect(dish).not.toContainText(/湯汁攝取量|醬料攝取量|跟著份量/)
  const portion = dish.getByRole('group', { name: '實際食用份量' })
  await expect(portion.getByRole('button', { name: '整份' })).toHaveAttribute('aria-pressed', 'true')
  await portion.getByRole('button', { name: '½ 份' }).tap()
  await expect(cells(page, '熱量')).toHaveText(['0', '370', '370'])
  await expect(button(page, '加入晚餐（2 道）')).toBeEnabled()
  await button(page, '食材明細（3 項）').tap()
  await dish.getByLabel('餐點名稱').fill('小碗麵疙瘩')
  // 麵疙瘩、湯和調味料均吃一半，奶茶維持整杯。湯缺少的營養值不能算成零。
  await expect(cells(page, '蛋白質')).toHaveText(['0', '已知 13', '已知 13'])
  await expect(cells(page, '碳水')).toHaveText(['0', '已知 63', '已知 63'])
  await expect(cells(page, '脂肪')).toHaveText(['0', '已知 4', '已知 4'])
  await expect(page.locator('.meal-preview')).toContainText('脂肪 1 項待補')
  await page.reload()
  await openImport(page, true)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle(page)).toContainText('小碗麵疙瘩')
  await expect(toggle(page)).toContainText('½ 份')
  await expect(toggle(page)).not.toContainText(/湯汁|醬料/)
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['0', '370', '370'])
  await button(page, '加入晚餐（2 道）').tap()
  await expect(page.locator('.goal-summary')).toContainText('370 / 1500 kcal')
  await expect(page.locator('.goal-summary')).toContainText('蛋白質 已知 13 / 110 g')
  await expect(page.getByRole('button', { name: /奶茶/ })).toContainText('100 kcal')
  const summary = page.getByRole('button', { name: /小碗麵疙瘩/ })
  await expect(summary).toContainText('270 kcal')
  await expect(page.getByText('AI 估算')).toHaveCount(0)
  await summary.tap()
  await expect(page.getByText('AI 估算')).toHaveCount(1)
  await expect(button(page, '編輯 手工麵疙瘩')).toContainText('120 g')
  await expect(button(page, '編輯 調味料')).toContainText('20 g')
  await expect(button(page, '編輯 濃湯')).toContainText('150 g')
  await expect(button(page, '編輯 濃湯')).toContainText('待補填')
  await expect(page.getByText(/依碗的深度估算/)).not.toBeVisible()
  await page.getByText('查看估算依據').tap()
  await expect(page.getByText(/依碗的深度估算/)).toBeVisible()
  await navigate(page, '首頁')
  await expect(page.getByRole('region', { name: '今日營養' })).toContainText('今日剩餘 1130 kcal')
})

test('只提示可能重複的配料與 AI 標出的疑問，移除後重算並保留同名不同道', async ({ page }) => {
  await openImport(page)
  const name = '客製冰淇淋紅茶拿鐵'
  await reply(page).fill(JSON.stringify({ dishes: [
    { name, questions: ['有加糖嗎？'], items: [
      { name: '無糖紅茶', grams: 200, kcal: 0, protein: 0, carbs: 0, fat: 0, note: '杯子大小僅供估算' },
      { name: '珍珠', grams: 45, kcal: 77 },
      { name: '波霸', grams: 45, kcal: 77 },
    ] },
    { name, items: [{ name: '另一杯', grams: 240, kcal: 120 }] },
  ] }))
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle(page, 2)).toHaveAttribute('aria-expanded', 'false')
  await expect(dishAt(page)).toContainText('有加糖嗎？')
  await expect(dishAt(page, 2)).not.toContainText('有加糖嗎？')
  await expect(reply(page)).not.toBeVisible()
  await button(page, '查看或修改 AI 回覆').tap()
  await expect(reply(page)).toHaveValue(/杯子大小僅供估算/)
  await button(page, '收合 AI 回覆').tap()
  await expect(dishAt(page).getByText(/珍珠和波霸/)).toBeVisible()
  await expect(dishAt(page).getByRole('checkbox')).toHaveCount(0)
  await expect(page.getByText(/杯子大小僅供估算/)).not.toBeVisible()
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['0', '274', '274'])
  await button(page, '食材明細（3 項）').tap()
  await button(page, '移除 波霸').tap()
  await expect(dishAt(page).getByText(/珍珠和波霸/)).toHaveCount(0)
  await toggle(page).tap()
  await expect(dishAt(page).getByText(/有加糖/)).toBeHidden()
  await expect(cells(page, '熱量')).toHaveText(['0', '197', '197'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await button(page, '加入晚餐（2 道）').tap()
  await expect(page.getByRole('button', { name: /客製冰淇淋紅茶拿鐵/ })).toHaveCount(2)
  await expect(page.getByText(/需要確認|有加糖/)).toHaveCount(0)
  await expect(page.locator('.goal-summary')).toContainText('197 / 1500 kcal')
})

test('無效餐點整批停止，舊陣列保留未知與零，同名食材按食材庫及自訂比例預覽', async ({ page }) => {
  await openImport(page)
  const yogurt = { name: '無糖希臘優格（脫脂）', grams: 200, kcal: 999 }
  await reply(page).fill(JSON.stringify({ dishes: [{ name: '優格', items: [yogurt] }, { name: '配料', items: [] }] }))
  await expect(page.getByRole('alert')).toContainText('第 2 道沒有食材')
  await expect(page.getByRole('button', { name: /加入晚餐/ })).toHaveCount(0)
  await reply(page).fill(JSON.stringify({ dishes: [{ items: [yogurt, { name: '配料', kcal: -12 }] }] }))
  await expect(page.getByRole('alert')).toContainText('第 2 項缺少名稱或有效熱量')
  await reply(page).fill(JSON.stringify([yogurt, { name: '杏仁粉末', kcal: 40, protein: 0, fat: 0 }]))
  await toggle(page).tap()
  await button(page, '食材明細（2 項）').tap()
  await expect(page.getByText(/使用食材庫的數值/)).toBeVisible()
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['0', '158', '158'])
  await button(page, '¾ 份').tap()
  await expect(cells(page, '熱量')).toHaveText(['0', '119', '119'])
  await button(page, '¼ 份').tap()
  await expect(cells(page, '熱量')).toHaveText(['0', '40', '40'])
  await button(page, '自訂').tap()
  await page.getByLabel('自訂份量').fill('0')
  await expect(button(page, '加入晚餐（2 項）')).toBeDisabled()
  await page.getByLabel('自訂份量').fill('125')
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['0', '198', '198'])
  await expect(cells(page, '蛋白質')).toHaveText(['0', '25.8', '25.8'])
  await expect(cells(page, '碳水')).toHaveText(['0', /^已知 /, /^已知 /])
  await expect(page.locator('.meal-preview')).toContainText('碳水 1 項待補')
  await page.getByLabel('餐點名稱').fill('杏仁優格')
  await button(page, '加入晚餐（2 項）').tap()
  await expect(page.getByRole('button', { name: /杏仁優格/ })).toContainText('待補填')
  await expect(page.locator('.goal-summary')).toContainText('198 / 1500 kcal')
})

test('更新前已修改重量的 AI 草稿不從原文重算，保留調整後數值', async ({ page }) => {
  await page.evaluate(() => {
    const base = { name: '無糖豆奶', grams: 100, kcal: 32, protein: 3, carbs: 2, fat: 1, suspect: false }
    const rows = [{ base, name: '自己調整的豆奶', grams: 250 }]
    const ai = { text: JSON.stringify({ items: [base] }), rows, error: '' }
    sessionStorage.setItem('fitness:meal-draft:add:2026-03-02:dinner', JSON.stringify({
      mode: 'ai', name: '', manual: { kcal: '', protein: '', carbs: '', fat: '' }, ai,
    }))
  })
  await openImport(page, true)
  await toggle(page).tap()
  await button(page, '食材明細（1 項）').tap()
  await expect(page.getByLabel(/自己調整的豆奶 重量/)).toHaveValue('250')
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['0', '80', '80'])
  await button(page, '加入晚餐（1 項）').tap()
  await expect(page.locator('.dish-summary', { hasText: '自己調整的豆奶' })).toContainText('80 kcal')
})

test('舊草稿忽略湯醬比例，保留調整過的重量，接續時只換算一次原本的均分人數', async ({ page }) => {
  const key = 'fitness:meal-draft:add:2026-03-02:dinner'
  await page.evaluate(key => {
    const items = [
      { name: '手工湯麵', kind: 'main', grams: 200, kcal: 300 },
      { name: '麵湯', kind: 'soup', grams: 300, kcal: 90 },
      { name: '辣醬', kind: 'sauce', grams: 60, kcal: 60 },
    ]
    const rows = items.map(base => ({ base, name: base.name, grams: base.kind === 'main' ? 240 : base.grams }))
    const dish = {
      name: '手工湯麵', rows, questions: [], legacy: false, needsSharingCheck: true, sharingConfirmed: true,
      percent: 100, people: 3, soup: 0, sauce: 50,
    }
    const ai = { text: JSON.stringify({ dishes: [{ name: dish.name, items }] }), rows: [], error: '', dishes: [dish] }
    sessionStorage.setItem(key, JSON.stringify({ mode: 'ai', ai }))
  }, key)
  await openImport(page, true)
  // 使用者把麵的重量從 200 g 改為 240 g，整份為 360 + 90 + 60 = 510 kcal。
  await expect(toggle(page)).toContainText('33.33%')
  await expect(toggle(page)).not.toContainText(/湯汁|醬料/)
  await expect(toggle(page)).toContainText('170 kcal')
  await toggle(page).tap()
  await expect(button(page, '自訂')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('自訂份量（%）')).toHaveValue('33.33')
  await expect(dishAt(page).getByRole('combobox')).toHaveCount(0)
  await button(page, '食材明細（3 項）').tap()
  await expect(dishAt(page)).toContainText('實吃 80 g')
  await expect(dishAt(page)).toContainText('實吃 100 g')
  await expect(dishAt(page)).toContainText('實吃 20 g')
  await page.getByLabel('餐點名稱').fill('半碗麵')
  const saved = () => page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).ai.dishes[0], key)
  await expect.poll(saved).toMatchObject({ name: '半碗麵', percent: 100 / 3 })
  const updated = await saved()
  for (const key of ['people', 'soup', 'sauce']) expect(updated).not.toHaveProperty(key)
  await page.reload()
  await openImport(page, true)
  await expect(toggle(page)).toContainText('170 kcal')
  await toggle(page).tap()
  await button(page, '½ 份').tap()
  await expect(toggle(page)).toContainText('255 kcal')
  await button(page, '加入晚餐（1 道）').tap()
  await expect(page.locator('.goal-summary')).toContainText('255 / 1500 kcal')
})

test('沒有共食欄位的舊草稿也只用整道份量，已存入日誌的湯醬仍保留原數值', async ({ page }) => {
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const items = [
      { name: '麵湯', kind: 'soup', grams: 300, kcal: 90 },
      { name: '辣醬', kind: 'sauce', grams: 60, kcal: 60 },
    ]
    const rows = items.map(base => ({ name: base.name, grams: base.grams, base }))
    const dish = { name: '晚餐湯品', legacy: false, questions: [], percent: 50, soup: 0, sauce: 25, rows }
    const ai = { text: '', rows: [], error: '', dishes: [dish] }
    sessionStorage.setItem('fitness:meal-draft:add:2026-03-02:dinner', JSON.stringify({ mode: 'ai', ai }))
    const request = indexedDB.open('fitness-coach')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('mealLogs', 'readwrite')
      const lunch = { date: '2026-03-02', meal: 'lunch', source: 'ai', dishName: '午餐湯品', dishId: 'old' }
      tx.objectStore('mealLogs').add({ ...lunch, ...items[0] })
      tx.objectStore('mealLogs').add({ ...lunch, ...items[1], grams: 15, kcal: 15 })
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  await openImport(page, true)
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['105', '75', '180'])
  await button(page, '加入晚餐（1 道）').tap()
  await expect(page.locator('.goal-summary')).toContainText('180 / 1500 kcal')
  await page.locator('.dish-summary', { hasText: '午餐湯品' }).tap()
  await expect(button(page, '編輯 麵湯')).toContainText('300 g')
  await expect(button(page, '編輯 辣醬')).toContainText('15 g')
})

test('舊草稿均分可直接顯示半份，未填完的人數改由份量修正', async ({ page }) => {
  await page.evaluate(() => {
    const dishes = [2, 0].map((people, i) => {
      const base = { name: '便當配菜' + i, grams: 100, kcal: 120 }
      return { name: base.name, legacy: false, questions: [], percent: 100, people,
        rows: [{ name: base.name, grams: 100, base }] }
    })
    sessionStorage.setItem('fitness:meal-draft:add:2026-03-02:dinner', JSON.stringify({
      mode: 'ai', ai: { text: '', rows: [], error: '', dishes },
    }))
  })
  await openImport(page, true)
  await expect(toggle(page)).toContainText('½ 份')
  await expect(toggle(page)).toContainText('60 kcal')
  await expect(button(page, '加入晚餐（2 道）')).toBeDisabled()
  await expect(dishAt(page, 2).getByRole('alert')).toContainText('自訂份量須大於 0%')
  await dishAt(page, 2).getByRole('button', { name: '¼ 份' }).tap()
  await button(page, '加入晚餐（2 道）').tap()
  await expect(page.locator('.goal-summary')).toContainText('90 / 1500 kcal')
})

test('舊 AI 回覆的共食標記不再展開或阻擋加入，移除相鄰餐點不混用份量', async ({ page }) => {
  await openImport(page)
  await reply(page).fill(JSON.stringify({ dishes: [
    { name: '紅茶', items: [{ name: '無糖紅茶', kcal: 0 }] },
    { name: '涼拌豆腐', needsSharingCheck: true, items: [{ name: '豆腐', grams: 120, kcal: 200 }] },
    { name: '湯麵', items: [{ name: '手工麵', kcal: 300 }, { name: '雞湯', kcal: 60, kind: 'soup' }] },
  ] }))
  await expect(page.locator('.ai-batch')).toContainText('560 kcal')
  await expect(page.locator('.ai-dish-toggle[aria-expanded=true]')).toHaveCount(0)
  await expect(button(page, '加入晚餐（3 道）')).toBeEnabled()
  await toggle(page, 2).tap()
  await expect(page.getByText(/共食人數|自己吃|自訂人數|人均分/)).toHaveCount(0)
  await expect(dishAt(page, 2).getByRole('group')).toHaveCount(1)
  await dishAt(page, 2).getByRole('button', { name: '½ 份' }).tap()
  await expect(page.locator('.ai-batch')).toContainText('460 kcal')
  await toggle(page, 3).tap()
  await dishAt(page, 3).getByRole('button', { name: '¾ 份' }).tap()
  await expect(page.locator('.ai-batch')).toContainText('370 kcal')
  await compare(page)
  await expect(cells(page, '熱量')).toHaveText(['0', '370', '370'])
  await toggle(page, 3).tap()
  await toggle(page).tap()
  await dishAt(page).getByRole('button', { name: '移除整道' }).tap()
  await expect(toggle(page)).toContainText('涼拌豆腐')
  await expect(toggle(page)).toContainText('½ 份')
  await expect(toggle(page)).toContainText('100 kcal')
  await expect(toggle(page, 2)).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle(page, 2)).toContainText('¾ 份')
  await expect(toggle(page, 2)).toContainText('270 kcal')
  await button(page, '加入晚餐（2 道）').tap()
  await expect(page.locator('.goal-summary')).toContainText('370 / 1500')
  await expect(page.locator('.dish-summary')).toHaveCount(2)
})

test('含醬主菜、明確標示的食材和無重量的醬料都跟著自訂份量換算', async ({ page }) => {
  await openImport(page)
  await reply(page).fill(JSON.stringify({ dishes: [
    { name: '沙拉套餐', items: [
      { name: '雞胸沙拉佐和風醬', kcal: 200 },
      { name: '沙拉醬三明治', kcal: 180 },
      { name: '沾醬', kind: 'main', kcal: 10 },
      { name: '淋醬', grams: 10, kcal: 20 },
      { name: '日式胡麻沙拉醬', kcal: 30 },
      { name: '油醋汁', kcal: 5 },
      { name: '凱薩醬（另附）', kcal: 35 },
    ] },
  ] }))
  await expect(page.locator('.ai-batch')).toContainText('480 kcal')
  await toggle(page).tap()
  await expect(page.getByLabel('醬料攝取量')).toHaveCount(0)
  await button(page, '自訂').tap()
  await page.getByLabel('自訂份量').fill('40')
  await expect(page.locator('.ai-batch')).toContainText('192 kcal')
  await button(page, '加入晚餐（1 道）').tap()
  await page.locator('.dish-summary').tap()
  await expect(page.locator('.dish-ingredients button')).toHaveCount(7)
  await expect(button(page, '編輯 沾醬')).toContainText('4 kcal')
  await expect(button(page, '編輯 淋醬')).toContainText('4 g')
  await expect(button(page, '編輯 日式胡麻沙拉醬')).toContainText('12 kcal')
})
