import type { Macros } from './nutrition'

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

export interface ImportItem extends Macros {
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

function macros(o: Record<string, unknown>): Macros | undefined {
  const kcal = num(o.kcal ?? o.calories ?? o.energy)
  if (kcal == null) return undefined
  return {
    kcal,
    protein: num(o.protein) ?? 0,
    carbs: num(o.carbs ?? o.carb ?? o.carbohydrates ?? o.carbohydrate) ?? 0,
    fat: num(o.fat) ?? 0,
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function isSuspect(m: Macros): boolean {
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
    items.push({ name, grams: num(raw.grams ?? raw.weight) ?? 0, note: typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : undefined, ...m, suspect: isSuspect(m) })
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
  if (m.kcal > 900) return { ok: false, error: `每 100 公克 ${m.kcal} kcal 超出食物可能的範圍，可能是把「每份」當成「每 100 公克」了，請回頭確認。` }
  const u = typeof raw!.unit === 'string' ? raw!.unit.trim().toLowerCase() : ''
  const unit = u === 'ml' || u === '毫升' ? 'ml' as const : 'g' as const
  return { ok: true, value: { name, unit, ...m } }
}
