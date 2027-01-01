import { hasMacroGap, type Macros, type PartialMacros } from './nutrition'

/**
 * 「貼上 AI 回覆」的提示詞與解析。
 * App 不呼叫任何 AI 服務：使用者把提示詞和照片貼到自己慣用的 AI 聊天裡，
 * 再把回覆整段貼回來，由這裡取出結尾的 JSON。
 */

export const MEAL_PROMPT = `請分析我附上的餐點照片（以及下方的補充說明），估算每一項食材的重量與營養成分。

要求：
1. 把餐點拆成個別食材或品項，分別估算可食部分的重量（公克）。
2. 一定要另外列一項「烹調用油與醬料」，估計這一餐用到的油、糖與醬汁；確定沒有的話，重量與營養都填 0。
3. 每一項給出該重量下的熱量（kcal）、蛋白質、碳水化合物、脂肪（公克）。
4. 看不清楚或不確定的地方，用常見份量估計，並在 note 欄位用一句話寫下你的假設。
5. 先用一兩句話說明判斷，然後在回覆的最後輸出下面格式的 JSON，放在 \`\`\`json 程式碼區塊裡。數字不要加單位，name 用繁體中文。

\`\`\`json
{"items":[{"name":"白飯","grams":150,"kcal":195,"protein":4,"carbs":43,"fat":0.5,"note":""}]}
\`\`\`

補充說明（照片看不出來的資訊，例如份量、是否去皮、醬料多寡；沒有就留空）：
`

export const LABEL_PROMPT = `請讀取我附上的營養標示照片，整理成「每 100 公克」的數值；包裝是以毫升標示的液體，則整理成「每 100 毫升」。

要求：
1. 以標示上印的數字為準，不要估計。標示若只有「每份」，請用每份的重量（或容量）換算成每 100 公克（或每 100 毫升），並說明換算方式。不要在公克和毫升之間互相換算。
2. 名稱用包裝上的產品名稱，簡短即可，使用繁體中文。
3. 在回覆的最後輸出下面格式的 JSON，放在 \`\`\`json 程式碼區塊裡。數字不要加單位。unit 填 "g"（每 100 公克）或 "ml"（每 100 毫升）。

\`\`\`json
{"food":{"name":"產品名稱","unit":"g","kcal":0,"protein":0,"carbs":0,"fat":0}}
\`\`\`
`

export interface ImportItem extends PartialMacros {
  name: string
  grams: number
  note?: string
  /** 熱量與三大營養素換算出的熱量差距過大，數字可能有誤 */
  suspect: boolean
}

export interface ImportedFood extends Macros {
  name: string
  /** 標示的計量基準：每 100 公克或每 100 毫升 */
  unit: 'g' | 'ml'
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** 從整段回覆裡找出 JSON：優先取最後一個程式碼區塊，否則取最外層的大括號或中括號 */
function extractJson(text: string): unknown {
  const clean = text.replace(/[“”＂]/g, '"').replace(/[‘’]/g, "'")
  const candidates: string[] = []
  for (const m of clean.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)) candidates.unshift(m[1])
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const a = clean.indexOf(open), b = clean.lastIndexOf(close)
    if (a >= 0 && b > a) candidates.push(clean.slice(a, b + 1))
  }
  for (const c of candidates) {
    for (const s of [c, c.replace(/,\s*([}\]])/g, '$1')]) {
      try {
        return JSON.parse(s.trim())
      } catch {
        // 換下一個候選
      }
    }
  }
  return undefined
}

/** 接受數字，或像 "195 kcal" 這種帶單位的字串 */
function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v.replace(/,/g, '')) : NaN
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

/** 回覆裡沒給的營養素保留為未知，不補 0 */
function macros(o: Record<string, unknown>): PartialMacros | undefined {
  const kcal = num(o.kcal ?? o.calories ?? o.energy)
  if (kcal == null) return undefined
  return {
    kcal,
    protein: num(o.protein),
    carbs: num(o.carbs ?? o.carb ?? o.carbohydrates ?? o.carbohydrate),
    fat: num(o.fat),
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 食材庫的營養值必須齊全，缺的補 0 */
const filled = (m: PartialMacros): Macros => ({ kcal: m.kcal, protein: m.protein ?? 0, carbs: m.carbs ?? 0, fat: m.fat ?? 0 })

function isSuspect(p: PartialMacros): boolean {
  const m = filled(p)
  const fromMacros = m.protein * 4 + m.carbs * 4 + m.fat * 9
  return Math.abs(m.kcal - fromMacros) > Math.max(50, m.kcal * 0.25)
}

export function parseMeal(text: string): Result<ImportItem[]> {
  if (!text.trim()) return { ok: false, error: '' }
  const json = extractJson(text)
  const list = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.items) ? json.items : null
  if (!list) return { ok: false, error: '找不到結果。請確認貼上的是 AI 的完整回覆，結尾要有 {"items": [...]} 這段。' }
  const items: ImportItem[] = []
  for (const raw of list) {
    if (!isObj(raw)) continue
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    const m = macros(raw)
    if (!name || !m) continue
    items.push({ name, grams: num(raw.grams ?? raw.weight) ?? 0, note: typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : undefined, ...m, suspect: !hasMacroGap(m) && isSuspect(m) })
  }
  if (!items.length) return { ok: false, error: '回覆裡沒有可用的項目：每一項至少要有名稱和熱量。' }
  return { ok: true, value: items }
}

export function parseLabel(text: string): Result<ImportedFood> {
  if (!text.trim()) return { ok: false, error: '' }
  const json = extractJson(text)
  const raw = isObj(json) && isObj(json.food) ? json.food : isObj(json) ? json : null
  const name = raw && typeof raw.name === 'string' ? raw.name.trim() : ''
  const m = raw ? macros(raw) : undefined
  if (!name || !m) return { ok: false, error: '找不到結果。請確認貼上的是 AI 的完整回覆，結尾要有 {"food": {...}} 這段。' }
  if (hasMacroGap(m)) return { ok: false, error: '回覆裡缺少蛋白質、碳水或脂肪。請 AI 對照標示補齊，標示上是 0 的也要填 0。' }
  if (m.kcal > 900) return { ok: false, error: `每 100 公克 ${m.kcal} kcal 超出食物可能的範圍，可能是把「每份」當成「每 100 公克」了，請回頭確認。` }
  const u = typeof raw!.unit === 'string' ? raw!.unit.trim().toLowerCase() : ''
  const unit = u === 'ml' || u === '毫升' ? 'ml' as const : 'g' as const
  return { ok: true, value: { name, unit, ...filled(m) } }
}

// ── 食譜匯入 ─────────────────────────────────────────────

export const RECIPE_PROMPT = `請把這份食譜整理成我的飲食紀錄 App 可以匯入的格式。食譜就是我們上面討論的那一份；如果上面沒有，我會把食譜貼在最後。

要求：
1. 每樣食材都換算成公克（g）；包裝以毫升標示的液體才用毫升（ml）。例如「雞蛋 1 顆」寫成 55 g、「醬油 1 茶匙」寫成 5 g。
2. 重量一律用下鍋前的生重或乾重，不要用煮熟後的重量。
3. 每樣食材附上「每 100 g（或每 100 ml）」的熱量與三大營養素，用常見的食品營養資料估計，不要用整道菜的總量去回推。
4. 熱量可以忽略的調味料（鹽、胡椒、少量的蔥薑蒜）不用列。油、糖、醬料、勾芡用的粉、高湯要列。
5. 食材名稱簡短、使用繁體中文，生熟或狀態會影響營養的請寫在名稱裡，例如「蝦仁（生）」「嫩豆腐」。
6. notes 放做法的重點，幾行即可，用 \\n 換行。
7. 在回覆的最後輸出下面格式的 JSON，放在 \`\`\`json 程式碼區塊裡。數字不要加單位。

\`\`\`json
{"recipe":{"name":"食譜名稱","servings":1,"notes":"做法重點","items":[{"name":"食材名稱","amount":0,"unit":"g","per100":{"kcal":0,"protein":0,"carbs":0,"fat":0}}]}}
\`\`\`

食譜（上面已經有的話可以留空）：
`

export interface ImportedRecipeItem {
  name: string
  /** 整份食譜的用量 */
  amount: number
  unit: 'g' | 'ml'
  /** AI 估的每 100 g（或 mL）營養；食材庫已有同名食材時不採用 */
  per100: Macros
  /** 每 100 的數值不合理（超過 900 kcal，或熱量和三大營養素對不上） */
  suspect: boolean
}

export interface ImportedRecipe {
  name: string
  servings: number
  notes?: string
  items: ImportedRecipeItem[]
}

export function parseRecipe(text: string): Result<ImportedRecipe> {
  if (!text.trim()) return { ok: false, error: '' }
  const json = extractJson(text)
  const raw = isObj(json) && isObj(json.recipe) ? json.recipe : isObj(json) && Array.isArray(json.items) ? json : null
  if (!raw || !Array.isArray(raw.items)) {
    return { ok: false, error: '找不到結果。請確認貼上的是 AI 的完整回覆，結尾要有 {"recipe": {...}} 這段。' }
  }
  const items: ImportedRecipeItem[] = []
  for (const it of raw.items) {
    if (!isObj(it)) continue
    const name = typeof it.name === 'string' ? it.name.trim() : ''
    const amount = num(it.amount ?? it.grams ?? it.weight)
    const per = isObj(it.per100) ? macros(it.per100) : isObj(it.per100g) ? macros(it.per100g) : undefined
    if (!name || !amount || !per) continue
    const u = typeof it.unit === 'string' ? it.unit.trim().toLowerCase() : ''
    items.push({ name, amount, unit: u === 'ml' || u === '毫升' ? 'ml' : 'g', per100: filled(per), suspect: hasMacroGap(per) || per.kcal > 900 || isSuspect(per) })
  }
  if (!items.length) return { ok: false, error: '回覆裡沒有可用的食材：每一項至少要有名稱、用量，和每 100 g 的熱量。' }
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'AI 匯入的食譜'
  const notes = typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.replace(/\\n/g, '\n').trim() : undefined
  return { ok: true, value: { name, servings: Math.max(1, Math.round(num(raw.servings) ?? 1)), notes, items } }
}
