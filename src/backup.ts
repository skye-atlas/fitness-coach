import type { Table as DexieTable } from 'dexie'
import { CARDIO_ACTIVITIES } from './cardio'
import { BREAKFAST_GROUPS, clearLegacyBlank, db, TABLES } from './db'
import { clearMealDrafts } from './mealDrafts'
import { parseYmd, ymd } from './nutrition'
import { ACTIVITY } from './plan'

// 相容第四版舊備份中僅含未食用標記的日期。
const VERSION = 4
const CHOICE = 'breakfast-choice'
const SKIP = 'breakfast-skip'
type Table = typeof TABLES[number]
type Data = { [T in Table]: (typeof db)[T] extends DexieTable<infer Item, infer _Key, infer _Insert> ? Item[] : never }
type Breakfast = { choice: Record<string, number>; skipped: { date: string; keys: Record<string, boolean> } }
type Row = Record<string, unknown>
type Check = (v: unknown) => boolean
type Fields = Record<string, Check>

export class BackupError extends Error {}

const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const optional = (check: Check): Check => v => v === undefined || check(v)
const oneOf = (...values: string[]): Check => v => typeof v === 'string' && values.includes(v)
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const positive: Check = v => number(v) && v > 0
const nonnegative: Check = v => number(v) && v >= 0
const integer = (min: number, max = Number.MAX_SAFE_INTEGER): Check =>
  v => number(v) && Number.isSafeInteger(v) && v >= min && v <= max
const id = integer(1)
const text: Check = v => typeof v === 'string'
const name: Check = v => typeof v === 'string' && !!v.trim()
const bool: Check = v => typeof v === 'boolean'
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && ymd(parseYmd(v)) === v
const recorded: Check = v => date(v) && v <= ymd(new Date())
const percentage: Check = v => number(v) && v > 0 && v < 100
const groups = BREAKFAST_GROUPS.map(g => g.key)
const goal = { kcalGoal: positive, proteinGoal: nonnegative, carbGoal: nonnegative, fatGoal: nonnegative, tdee: positive }
const workoutDays = integer(0, 7)
const meal = oneOf('breakfast', 'lunch', 'dinner', 'snack')
const skippedMeals: Check = v => Array.isArray(v) && v.every(meal) && new Set(v).size === v.length

const labels: Record<Table, string> = {
  foods: '食材', recipes: '食譜', mealPlans: '飲食計畫', mealLogs: '飲食紀錄', bodyLogs: '體態紀錄',
  exercises: '訓練動作', sessions: '肌力訓練', settings: '個人設定', breakfastOptions: '早餐選項',
  cardioLogs: '有氧訓練', goalHistory: '目標歷史', dayMarks: '飲食確認',
}
// 資料型別新增欄位時，編譯器也會要求補上對應的備份檢查。
const fields: { [T in Table]: Record<keyof Data[T][number], Check> } = {
  foods: {
    id, name, unit: optional(oneOf('g', 'ml')), source: optional(oneOf('ai')),
    kcal: nonnegative, protein: nonnegative, carbs: nonnegative, fat: nonnegative,
  },
  recipes: { id, name, items: Array.isArray, notes: optional(text) },
  mealPlans: { dayOfMonth: integer(1, 31), recipeId: id },
  mealLogs: {
    id, date: recorded, name, meal, detail: optional(text),
    kind: optional(oneOf('main', 'soup', 'sauce')),
    importId: optional(name), dishId: optional(name), dishName: optional(name), grams: optional(nonnegative),
    kcal: nonnegative, protein: optional(nonnegative), carbs: optional(nonnegative), fat: optional(nonnegative),
    recipeId: optional(id), source: optional(oneOf('ai')), portion: optional(positive), edited: optional(bool),
    slot: optional(oneOf('drink', ...groups)),
  },
  bodyLogs: { date: recorded, weight: optional(positive), waist: optional(positive), bodyFat: optional(percentage) },
  exercises: {
    id, name, muscle: name, nameEn: optional(text), cue: optional(text), timed: optional(bool),
    noAuto: optional(bool), media: optional(text), archived: optional(bool),
  },
  sessions: {
    id, date: recorded, sets: Array.isArray, plan: optional(Array.isArray), finished: optional(bool),
    title: optional(text), note: optional(text), kind: optional(oneOf('coach', 'self')),
  },
  settings: {
    id: oneOf('main'), ...goal, targetBodyFat: percentage, weeklyWorkoutGoal: workoutDays,
    sex: optional(oneOf('female', 'male')), birthYear: optional(integer(1920, new Date().getFullYear())),
    heightCm: optional(v => number(v) && v >= 120 && v <= 220), activity: optional(oneOf(...Object.keys(ACTIVITY))),
    goalType: optional(oneOf('weight', 'bodyFat')), targetWeight: optional(positive), pace: optional(oneOf('gentle', 'standard')),
    weeklyCardioMinutes: optional(nonnegative), tdeeSource: optional(oneOf('estimate', 'calibrated', 'manual')),
    phase: optional(oneOf('cut', 'maintain', 'recomp')), calDeferUntil: optional(date), planStartDate: optional(date), planStartWeight: optional(positive),
  },
  breakfastOptions: { id, name, foodId: id, grams: positive, group: oneOf(...groups) },
  cardioLogs: {
    id, date: recorded, activity: oneOf(...CARDIO_ACTIVITIES.map(a => a.key)), minutes: positive,
    distanceKm: optional(nonnegative), speedKmh: optional(nonnegative), inclinePct: optional(nonnegative),
    level: optional(nonnegative), rpe: optional(integer(1, 10)), avgHr: optional(positive), note: optional(text),
  },
  goalHistory: {
    id, date, ...goal, startWeight: nonnegative, targetWeight: nonnegative, targetBodyFat: optional(percentage),
    source: optional(oneOf('plan', 'manual', 'calibrated', 'workout', 'baseline')), weeklyWorkoutGoal: optional(workoutDays),
    weeklyCardioMinutes: optional(v => v === null || nonnegative(v)), kind: optional(oneOf('new', 'adjust')), note: optional(text),
  },
  dayMarks: { date: recorded, dietDone: optional(bool), skippedMeals: optional(skippedMeals) },
}

const fieldNames: Record<string, string> = {
  date: '日期', name: '名稱', kcal: '熱量', protein: '蛋白質', carbs: '碳水', fat: '脂肪',
  id: '識別碼', recipeId: '食譜編號', foodId: '食材編號', exerciseId: '動作編號', dayOfMonth: '每月日期',
  grams: '用量', meal: '餐別', items: '食材清單', source: '來源', portion: '份量', slot: '早餐項目',
  importId: '匯入批次', dishId: '餐點識別碼', dishName: '餐點名稱', skippedMeals: '未食用餐次',
  weight: '重量', waist: '腰圍', bodyFat: '體脂率', sets: '訓練組數', reps: '次數或秒數', plan: '課表',
  kcalGoal: '每日熱量目標', tdee: '每日消耗', targetBodyFat: '目標體脂率', weeklyWorkoutGoal: '每週重訓目標',
  proteinGoal: '蛋白質目標', carbGoal: '碳水目標', fatGoal: '脂肪目標', sex: '性別', birthYear: '出生年', heightCm: '身高',
  phase: '計畫階段', calDeferUntil: '延後評估日期', dietDone: '確認狀態', group: '早餐分類', activity: '日常活動量', minutes: '分鐘數',
}

function checkFields(row: unknown, schema: Fields, where: string): asserts row is Row {
  if (!object(row)) throw new BackupError(where + '的格式不正確。')
  for (const [field, check] of Object.entries(schema)) {
    if (!check(row[field])) {
      if (check === recorded && date(row[field])) throw new BackupError(where + '的日期晚於今天。')
      const label = field === 'activity' && schema === fields.cardioLogs ? '運動項目' : fieldNames[field] ?? field
      throw new BackupError(where + '的「' + label + '」缺漏或無效。')
    }
  }
}

function validateData(raw: Row, version: number): Data {
  // 第一版最早只有十張表，後來才陸續加入目標歷史和飲食確認。
  if (version === 1) {
    if (raw.goalHistory === undefined && raw.dayMarks === undefined) raw.goalHistory = []
    if (raw.dayMarks === undefined) raw.dayMarks = []
  }
  for (const t of TABLES) {
    const rows = raw[t]
    if (!Array.isArray(rows)) throw new BackupError('缺少「' + labels[t] + '」資料表或格式不正確。')
    if (t === 'settings' && rows.length !== 1) throw new BackupError('備份必須包含一筆個人設定。')
    const seen = new Set<unknown>()
    const key = t === 'dayMarks' || t === 'bodyLogs' ? 'date' : t === 'mealPlans' ? 'dayOfMonth' : 'id'
    rows.forEach((row, i) => {
      const where = labels[t] + '第 ' + (i + 1) + ' 筆'
      checkFields(row, fields[t], where)
      if (seen.has(row[key])) throw new BackupError(where + '的識別碼或日期重複。')
      seen.add(row[key])
      if (t === 'bodyLogs' && row.weight == null && row.waist == null && row.bodyFat == null) {
        throw new BackupError(where + '缺少量測值。')
      }
    })
  }
  const data = raw as Data
  const foodIds = new Set(data.foods.map(r => r.id))
  const recipeIds = new Set(data.recipes.map(r => r.id))
  const exerciseIds = new Set(data.exercises.map(r => r.id))
  for (const r of data.recipes) {
    for (const item of r.items) {
      checkFields(item, { foodId: id, grams: positive }, '食譜 ' + r.id + ' 的食材')
      if (!foodIds.has(item.foodId)) throw new BackupError('食譜 ' + r.id + ' 找不到對應食材。')
    }
  }
  for (const r of data.breakfastOptions) {
    if (!foodIds.has(r.foodId)) throw new BackupError('早餐選項 ' + r.id + ' 找不到對應食材。')
  }
  // 飲食日誌是快照，原食譜可以已刪除。排程指向的配方則必須存在。
  for (const r of data.mealPlans) {
    if (!recipeIds.has(r.recipeId)) throw new BackupError('每月 ' + r.dayOfMonth + ' 日的排程缺少對應食譜。')
  }
  const eaten = new Map<string, Set<string>>()
  const dishes = new Map<string, string>()
  for (const r of data.mealLogs) {
    if (!eaten.has(r.date)) eaten.set(r.date, new Set())
    eaten.get(r.date)!.add(r.meal)
    // 舊紀錄沒有匯入批次，不從相鄰編號或同餐的 AI 來源猜測分組。
    if (r.importId != null && (!r.dishId || r.source !== 'ai')) throw new BackupError(r.date + ' 的匯入批次缺少 AI 餐點。')
    if (r.dishId == null && r.dishName == null) continue
    if (!r.dishId || !r.dishName) throw new BackupError('飲食紀錄 ' + r.id + ' 缺少餐點識別碼或餐點名稱。')
    const key = r.date + ':' + r.meal + ':' + r.dishId
    if (dishes.has(key) && dishes.get(key) !== r.dishName) throw new BackupError(r.date + ' 的同一道餐點名稱不一致。')
    dishes.set(key, r.dishName)
  }
  for (const r of data.dayMarks) {
    if (r.dietDone == null && !r.skippedMeals?.length) throw new BackupError(r.date + ' 缺少確認狀態或未食用餐次。')
    const recordedMeals = eaten.get(r.date)
    if (r.dietDone != null && !recordedMeals) throw new BackupError(r.date + ' 的確認狀態缺少對應飲食紀錄。')
    if (r.skippedMeals?.some(m => recordedMeals?.has(m))) throw new BackupError(r.date + ' 的未食用餐次已有飲食紀錄。')
  }
  for (const s of data.sessions) {
    for (const item of s.plan ?? []) {
      checkFields(item, { exerciseId: id, sets: id, reps: text, light: optional(bool) }, s.date + ' 的課表')
      if (!exerciseIds.has(item.exerciseId)) throw new BackupError(s.date + ' 的課表缺少對應動作。')
    }
    for (const set of s.sets) {
      checkFields(set, { exerciseId: id, weight: nonnegative, reps: id, rir: optional(integer(0, 10)), timed: optional(bool) }, s.date + ' 的訓練組數')
      if (!exerciseIds.has(set.exerciseId)) throw new BackupError(s.date + ' 的訓練紀錄缺少對應動作。')
    }
  }
  if (version === 1) data.mealLogs.forEach(clearLegacyBlank)
  return data
}

function breakfastState(input: unknown, options: Data['breakfastOptions'], exporting: boolean): Breakfast {
  const today = ymd(new Date())
  const result: Breakfast = { choice: {}, skipped: { date: today, keys: {} } }
  if (!object(input) || !object(input.choice) || !object(input.skipped) || !date(input.skipped.date) || !object(input.skipped.keys)) {
    throw new BackupError('早餐偏好的日期或格式不正確。')
  }
  for (const [key, value] of Object.entries(input.choice)) {
    // 使用者可能刪除曾選擇的項目。匯出時不要把失效的舊偏好寫進新檔。
    if (number(value) && options.some(o => o.group === key && o.id === value)) result.choice[key] = value
    else if (!exporting) throw new BackupError('早餐偏好找不到對應的早餐選項。')
  }
  for (const [key, value] of Object.entries(input.skipped.keys)) {
    if (typeof value !== 'boolean' || !['drink', ...groups].includes(key)) throw new BackupError('早餐排除項目無效。')
    if (input.skipped.date === today) result.skipped.keys[key] = value
  }
  return result
}

export function parseBackup(source: string) {
  let file: unknown
  try { file = JSON.parse(source) } catch { throw new BackupError('檔案不是完整的 JSON。') }
  if (!object(file) || file.app !== 'fitness-coach' || !object(file.data)) throw new BackupError('請選擇小芽的備份檔。')
  if (file.version !== 1 && file.version !== 2 && file.version !== 3 && file.version !== VERSION) throw new BackupError('不支援這個備份版本。')
  const data = validateData(file.data, file.version)
  // 舊檔沒有早餐偏好，不能沿用匯入裝置的選項或今天的排除紀錄。
  const breakfast = file.version >= 3 ? breakfastState(file.breakfast, data.breakfastOptions, false) : null
  return { data, breakfast }
}

const tables = TABLES.map(t => db.table(t))

export async function exportBackup() {
  return db.transaction('r', tables, async () => {
    const data = Object.fromEntries(await Promise.all(TABLES.map(async t => [t, await db.table(t).toArray()]))) as Data
    const empty = { choice: {}, skipped: { date: ymd(new Date()), keys: {} } }
    let breakfast: Breakfast
    try {
      breakfast = breakfastState({
        choice: JSON.parse(localStorage.getItem(CHOICE) ?? 'null') ?? empty.choice,
        skipped: JSON.parse(localStorage.getItem(SKIP) ?? 'null') ?? empty.skipped,
      }, data.breakfastOptions, true)
    } catch {
      // 早餐偏好損壞時仍保留匯出其他資料的救援路徑。
      breakfast = empty
    }
    return {
      file: { app: 'fitness-coach', version: VERSION, exportedAt: new Date().toISOString(), data, breakfast },
      warning: breakfast === empty ? '無法讀取早餐偏好，還原後請重新勾選早餐。' : '',
    }
  })
}

function writePreference(key: string, value: string | null) {
  if (value == null) localStorage.removeItem(key)
  else localStorage.setItem(key, value)
}

export async function restoreBackup({ data, breakfast }: ReturnType<typeof parseBackup>) {
  const choice = localStorage.getItem(CHOICE)
  const skip = localStorage.getItem(SKIP)
  let changed = false
  try {
    await db.transaction('rw', tables, async () => {
      for (const t of TABLES) {
        await db.table(t).clear()
        await db.table(t).bulkPut(data[t])
      }
      // 最後才寫入瀏覽器偏好。若儲存空間不足，讓整筆資料庫交易一起取消。
      changed = true
      writePreference(CHOICE, breakfast ? JSON.stringify(breakfast.choice) : null)
      writePreference(SKIP, breakfast ? JSON.stringify(breakfast.skipped) : null)
    })
  } catch (error) {
    if (changed) {
      writePreference(CHOICE, choice)
      writePreference(SKIP, skip)
    }
    throw error
  }
  clearMealDrafts()
  try { sessionStorage.removeItem('cardio-draft') } catch { /* 瀏覽器停用暫存 */ }
}
