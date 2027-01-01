import { hasMacroGap, type Macros, type PartialMacros } from './nutrition'

/**
 * 「貼上 AI 回覆」的提示詞與解析。
 * App 不呼叫任何 AI 服務：使用者把提示詞和照片貼到自己慣用的 AI 聊天裡，
 * 再把回覆整段貼回來，由這裡取出結尾的 JSON。
 */

export const MEAL_PROMPT = `請先辨識照片中的獨立料理，再估算每一道的食材與營養。請參考下方補充說明。

要求：
1. 每道料理各列為一道 dish，主食、小菜、飲料分開。用簡短自然的繁體中文命名，飲料的配料歸入同一杯。
2. 每道的 items 列出可食部分的重量（grams，公克），以及該重量的熱量（kcal）、蛋白質、碳水化合物、脂肪（公克）。不要另列合計，App 會自行加總。營養素無法估計時填 null，確定為零才填 0。
3. 烹調用油、糖與醬料歸入對應料理，只計一次。可分開喝的湯汁、可自行增減的醬料要分項，kind 分別填 "soup"、"sauce"，其他填 "main"。
4. 按照片中整道料理的份量估算，不要先除以人數或扣掉沒吃完的部分。若可能共食或無法判斷是否共食，將該道 needsSharingCheck 設為 true，留給我選擇人數。
5. 每項不確定的估算依據用一句話寫在 note。App 會讓我調整人數、份量、湯汁及醬料比例，questions 不必重問這些資訊。只有明顯影響統計的其他疑問才放入該道 questions，例如兩種配料可能重複。沒有疑問時填 []。
6. 最後輸出以下格式的 JSON，放在 \`\`\`json 程式碼區塊裡，數字不加單位。

\`\`\`json
{"dishes":[{"name":"白飯","needsSharingCheck":false,"questions":[],"items":[{"name":"白飯","kind":"main","grams":150,"kcal":195,"protein":4,"carbs":43,"fat":0.5,"note":"按一碗估算"}]}]}
\`\`\`

補充說明（例如份量、是否去皮或醬料多寡，沒有就留空）：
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
  kind?: 'main' | 'soup' | 'sauce'
  /** 熱量與三大營養素換算出的熱量差距過大，數字可能有誤 */
  suspect: boolean
}

export interface ImportDish {
  name?: string
  items: ImportItem[]
  questions: string[]
  needsSharingCheck: boolean
  legacy: boolean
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
  // 舊式單項陣列裡也只有一對大括號，須優先讀取完整陣列。
  if (clean.trimStart().startsWith('[')) candidates.push(clean)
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

/** 只認明確的醬料名稱。香煎雞腿佐胡麻醬、沙拉醬三明治等料理仍視為主食材。 */
export function isSauceName(name: string) {
  const label = name.trim()
    .replace(/\s+/g, '')
    .replace(/[（(](?:另附|另放|少量|外帶)[）)]$/, '')
    .replace(/[（(]?約?\d+(?:\.\d+)?(?:g|公克|克|ml|毫升)[）)]?$/i, '')
    .replace(/^(?:另附|另外附|隨附|少量|特製|自製|低脂|日式|美式|義式|義大利式)+/, '')
  if (/^(?:淋醬|醬料|醬汁|蘸醬|沾醬|沙拉醬|美乃滋|美奶滋|油醋汁)$/.test(label)) return true
  return /^(?:和風|胡麻|芝麻|凱薩|凱撒|千島|蜂蜜芥末|優格|油醋|巴薩米克|橄欖油醋|番茄|芥末|甜辣|辣椒|蒜蓉|蒜味|黑胡椒|照燒|泰式甜辣|水果)(?:沙拉|淋|沾|蘸)?醬汁?$/.test(label)
}

function mealItem(raw: unknown): ImportItem | null {
  if (!isObj(raw) || typeof raw.name !== 'string' || !raw.name.trim()) return null
  const m = macros(raw)
  if (!m) return null
  const name = raw.name.trim()
  const kind = raw.kind === 'soup' || raw.kind === 'sauce' || raw.kind === 'main' ? raw.kind
    : /湯底|湯汁|高湯|清湯|^湯$/.test(name) ? 'soup'
    : isSauceName(name) ? 'sauce' : 'main'
  return {
    name, kind, grams: num(raw.grams ?? raw.weight) ?? 0, ...m,
    note: typeof raw.note === 'string' ? raw.note.trim() || undefined : undefined,
    suspect: !hasMacroGap(m) && isSuspect(m),
  }
}

/** 一次貼上的舊格式有明確批次，保留為一道可改名的餐點。絕不沿用 AI 提供的合計。 */
export function parseMeal(text: string): Result<ImportDish[]> {
  if (!text.trim()) return { ok: false, error: '' }
  const json = extractJson(text)
  const nested = isObj(json) && 'dishes' in json
  const list = nested ? json.dishes : Array.isArray(json) ? [{ items: json }] : [json]
  if (!Array.isArray(list) || !list.length) return { ok: false, error: '請確認 AI 回覆的 dishes 至少包含一道餐點。' }
  const dishes: ImportDish[] = []
  for (const dish of list) {
    if (!isObj(dish) || !Array.isArray(dish.items)) {
      return { ok: false, error: '找不到餐點。請貼上含有 dishes 或舊版 items 的完整回覆。' }
    }
    const name = typeof dish.name === 'string' ? dish.name.trim() || undefined : undefined
    const items: ImportItem[] = []
    for (const row of dish.items) {
      const item = mealItem(row)
      if (!item) return { ok: false, error: `第 ${dishes.length + 1} 道的第 ${items.length + 1} 項缺少名稱或有效熱量，請修正後再匯入。` }
      items.push(item)
    }
    if (!items.length) return { ok: false, error: `第 ${dishes.length + 1} 道沒有食材，請補上 items 或移除這道料理。` }
    const questions = Array.isArray(dish.questions)
      ? dish.questions.flatMap(q => typeof q === 'string' && q.trim() ? [q.trim()] : []) : []
    dishes.push({ name, items, questions, legacy: !nested, needsSharingCheck: dish.needsSharingCheck === true })
  }
  return { ok: true, value: dishes }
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
