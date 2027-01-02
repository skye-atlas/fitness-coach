import { parseMeal, type ImportDish, type ImportItem } from './aiImport'
import { newDishId } from './dishes'
import type { Food } from './db'
import { foodMacros, sumMacros, type PartialMacros } from './nutrition'

interface Row {
  name: string
  grams: number
  base: ImportItem
}

export interface DishDraft extends Omit<ImportDish, 'items'> {
  /** 每次解析重新分配，刪除其中一道時保留其他料理各自的展開狀態。 */
  key?: string
  rows: Row[]
  percent: number
  custom?: boolean
  soup?: number
  sauce?: number
}

export interface ImportDraft {
  text: string
  error: string
  rows: Row[] // 舊版分頁可能有調整過重量的未送出草稿
  dishes?: DishDraft[]
}

export interface ImportedEntry {
  dishId: string
  dishName: string
  name: string
  kind?: ImportItem['kind']
  grams?: number
  detail?: string
  m: PartialMacros
}

export function mealDraft(text: string): ImportDraft {
  if (!text.trim()) return { text: '', rows: [], error: '' }
  const result = parseMeal(text)
  if (!result.ok) return { text, error: result.error, rows: [] }
  const dishes = result.value.map(({ items, ...info }) => ({
    ...info, key: newDishId(), percent: 100,
    rows: items.map(base => ({ name: base.name, grams: base.grams, base })),
  }))
  return { text, error: '', rows: [], dishes }
}

// 舊草稿的比例是相對於分到的那份。只在讀取時換算，下一次編輯即以整道料理為基準。
function actualPortion(d: DishDraft): DishDraft {
  if (!('people' in d)) return d
  const { people, key, name, legacy, questions, rows } = d
  const base = { key, name, legacy, questions, rows }
  if (typeof people !== 'number' || !Number.isSafeInteger(people) || people < 1) {
    return { ...base, percent: 0, custom: true }
  }
  return {
    ...base, percent: d.percent / people, custom: people === 1 && d.custom,
    soup: d.soup == null ? undefined : d.soup / people,
    sauce: d.sauce == null ? undefined : d.sauce / people,
  }
}

export function draftDishes({ dishes, rows }: ImportDraft): DishDraft[] {
  if (dishes) return dishes.map(actualPortion)
  return rows.length ? [{ rows, legacy: true, questions: [], percent: 100 }] : []
}

function computeRow(d: DishDraft, row: Row, foods: Map<string, Food>) {
  const { base, grams } = row
  const name = row.name.trim()
  // 湯汁或醬料另指定比例時，直接取代整道料理的比例。
  const override = base.kind === 'soup' || base.kind === 'sauce' ? d[base.kind] : undefined
  const share = (override ?? d.percent) / 100
  const actual = grams * share
  const food = foods.get(name)
  // 不拿毫升對公克，缺重量就依 AI 給的營養按比例換算。
  const local = food && food.unit !== 'ml' && grams > 0
  const factor = base.grams > 0 ? actual / base.grams : share
  const scale = (n?: number) => n == null ? undefined : n * factor
  const m = local ? foodMacros(food, actual) : {
    kcal: base.kcal * factor, protein: scale(base.protein), carbs: scale(base.carbs), fat: scale(base.fat),
  }
  return { ...row, actual, local, m, skip: override === 0 }
}

export function computeDish(d: DishDraft, foods: Map<string, Food>) {
  const rows = d.rows.map(r => computeRow(d, r, foods))
  const active = rows.filter(r => !r.skip)
  const name = d.name ?? (rows[0].name + (rows.length > 1 ? `等 ${rows.length} 項` : ''))
  const kcal = sumMacros(active.map(r => r.m)).kcal
  const error = !name.trim() ? '請填入餐點名稱。'
    : d.percent <= 0 || !Number.isFinite(d.percent) ? '自訂份量須大於 0%。'
    : !active.length ? '這道餐點沒有吃到的食材，請調整份量或移除整道。'
    : active.some(r => !r.name.trim()) ? '請填入品項名稱。'
    : active.some(r => r.base.grams > 0 && r.grams <= 0) ? '請填入大於 0 的重量，或移除沒吃的品項。'
    : !Number.isFinite(kcal) || active.some(r => !Number.isFinite(r.actual) || Object.values(r.m).some(n => n != null && !Number.isFinite(n))) ? '份量過大，請核對數值。'
    : ''

  const questions = new Set(d.questions)
  if (active.some(r => /珍珠/.test(r.name)) && active.some(r => /波霸/.test(r.name) && !/珍珠/.test(r.name)) &&
      !d.questions.some(q => /珍珠|波霸/.test(q))) {
    questions.add('珍珠和波霸是兩種配料嗎？若重複，請從食材明細移除一項。')
  }
  for (const r of active) {
    if (!r.local && r.base.suspect) questions.add(`${r.name}的熱量和三大營養素對不上，請核對數值。`)
  }
  return { draft: d, name, rows, active, kcal, error, questions: [...questions] }
}

export type ComputedDish = ReturnType<typeof computeDish>

/** 共用預覽的實吃數據，儲存時才產生識別碼，每道獨立。 */
export function dishEntries({ active, name }: ComputedDish): ImportedEntry[] {
  const dishId = newDishId()
  return active.map(r => ({
    dishId, dishName: name.trim(), name: r.name.trim(),
    grams: r.actual || undefined, kind: r.base.kind, detail: r.base.note, m: r.m,
  }))
}
