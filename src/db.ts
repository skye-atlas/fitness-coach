import Dexie, { type EntityTable, type Transaction } from 'dexie'
import { isLegacyBlank } from './nutrition'

// ── 資料型別 ──────────────────────────────────────────────

/** 食材：營養成分以每 100 g 計；包裝以每 100 mL 標示的液體則以每 100 mL 計 */
export interface Food {
  id: number
  name: string
  /** 計量單位；沒有這欄的舊資料視為公克。用量（食譜、日誌）也用同一個單位，不做公克與毫升的換算 */
  unit?: 'g' | 'ml'
  /** 數值的來源：ai 代表匯入食譜時由 AI 估算、還沒對照過標示 */
  source?: 'ai'
  kcal: number
  protein: number
  carbs: number
  fat: number
}

export interface RecipeItem {
  foodId: number
  grams: number
}

export interface Recipe {
  id: number
  name: string
  items: RecipeItem[]
  /** 做法與備註（選填）：烹調方式，或「白飯以熟重計」這類會影響記錄的細節 */
  notes?: string
}

/** 每月固定排程：每月幾號 → 哪份食譜（計畫，不等於實際攝取） */
export interface MealPlan {
  dayOfMonth: number
  recipeId: number
}

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack'

/** 實際飲食紀錄：營養值是寫入當下的快照，之後改食材或食譜不會影響歷史 */
export interface MealLog {
  id: number
  date: string // YYYY-MM-DD
  meal: MealType
  name: string
  detail?: string
  kcal: number
  /** 三大營養素沒填時不存這個欄位（未知）；0 代表確認為零 */
  protein?: number
  carbs?: number
  fat?: number
  recipeId?: number
  /** 資料來源；'ai' 表示由 AI 回覆匯入的估算值，沒標的是手動、食譜或食材計算 */
  source?: 'ai'
  /** 份量倍率；kcal 與營養素已經乘過，name 與 detail 是 1 份的描述。沒有這欄就是 1 份 */
  portion?: number
  /** 營養數值被手動覆寫過，和 detail 的食材克數不再對得起來 */
  edited?: boolean
  /** 由固定早餐一鍵記錄寫入時標記是哪一項（drink / egg / yogurt / fruit） */
  slot?: string
  /** 同一次 AI 貼上的料理共用；舊資料不推定批次。 */
  importId?: string
  kind?: 'main' | 'soup' | 'sauce'
  /** 同一天、同餐別、同一道料理共用識別碼與顯示名稱。未分組的歷史資料不需轉換。 */
  dishId?: string
  dishName?: string
  /** AI 匯入當下這項食材的實吃重量，編輯後另乘 portion。 */
  grams?: number
}

export interface BodyLog {
  date: string // YYYY-MM-DD
  weight?: number
  bodyFat?: number
  waist?: number
}

export interface Exercise {
  id: number
  name: string
  nameEn?: string
  muscle: string
  /** 動作備註（例如座椅位置、握法、要注意的地方），訓練模式做到這個動作時顯示 */
  cue?: string
  /** 計時動作（靜態撐住的動作）：每組記秒數、不記重量。秒數存在 WorkoutSet.reps，weight 固定為 0 */
  timed?: boolean
  /** 不自動排入推薦課表；手動選用與紀錄不受影響 */
  noAuto?: boolean
  /** 示範素材資料夾：public/exercises/<media>/0.jpg（起始）與 1.jpg（結束）；未設定時顯示替代畫面 */
  media?: string
  archived?: boolean
}

/** 課表中的一個動作：目標組數與次數範圍（文字，例如「10–12」或「30 秒」） */
export interface PlanItem {
  exerciseId: number
  sets: number
  reps: string
  /** 本次推薦的減量設定，續練或追加時沿用 */
  light?: boolean
}

export interface WorkoutSet {
  exerciseId: number
  weight: number
  reps: number
  rir?: number
  /** 寫入當下的單位，舊資料才沿用當時動作庫的 timed */
  timed?: boolean
}

export interface WorkoutSession {
  id: number
  date: string
  /** 已停用：早期用來區分教練課與自主訓練，舊紀錄可能還有這個值，App 不再讀取 */
  kind?: 'coach' | 'self'
  note?: string
  title?: string
  /** 預定課表（計畫）；sets 才是實際完成的紀錄 */
  plan?: PlanItem[]
  sets: WorkoutSet[]
  /** 使用者按了「完成訓練」或提前結束；沒做完課表也算完成，不再提醒續練 */
  finished?: boolean
}

export interface Settings {
  id: 'main'
  kcalGoal: number
  proteinGoal: number
  carbGoal: number
  fatGoal: number
  tdee: number
  targetBodyFat: number
  weeklyWorkoutGoal: number
  // ── 個人資料（規劃目標用；體重、體脂、腰圍一律讀體態紀錄，不在這裡重複存）──
  sex?: 'female' | 'male'
  birthYear?: number
  heightCm?: number
  activity?: 'sedentary' | 'light' | 'moderate' | 'active'
  // ── 目前計畫 ──
  goalType?: 'weight' | 'bodyFat'
  /** 目標體重；以體脂率為目標時是推算值 */
  targetWeight?: number
  pace?: 'gentle' | 'standard'
  weeklyCardioMinutes?: number
  /** TDEE 的來源：公式估算、體態頁校正、或手動輸入 */
  tdeeSource?: 'estimate' | 'calibrated' | 'manual'
  /**
   * 目前的階段：cut 減脂（沒有這欄時也視為減脂）、maintain 維持體重、
   * recomp 體態重組（熱量等於每日消耗，不設目標體重；goalType 是 bodyFat 時，目標體脂率只當長期參考）
   */
  phase?: 'cut' | 'maintain' | 'recomp'
  /** 體態重組期間延後調低熱量，到這天再評估 */
  calDeferUntil?: string
  /** 計畫生效日與當時的體重，里程碑由此起算 */
  planStartDate?: string
  planStartWeight?: number
}

/** 目標歷史：每次套用計畫或手動修改都留一筆，改目標不會覆蓋掉過去用過的數值 */
export interface GoalRecord {
  id: number
  date: string // 生效日 YYYY-MM-DD
  kcalGoal: number
  proteinGoal: number
  carbGoal: number
  fatGoal: number
  tdee: number
  startWeight: number
  targetWeight: number
  targetBodyFat?: number
  /**
   * 這筆是怎麼來的：規劃目標算出來的（舊紀錄沒有這欄，同樣視為 plan）、在進階設定手動改的、
   * 依體態頁的推算值校正的、只改了運動安排的，或第一次留歷史時補存的「在那之前的數值」。
   */
  source?: 'plan' | 'manual' | 'calibrated' | 'workout' | 'baseline'
  /** 當時的運動安排；較早的紀錄沒有存。有氧 null 代表當時沒有設定 */
  weeklyWorkoutGoal?: number
  weeklyCardioMinutes?: number | null
  /** new：開始新階段，起始日與起始體重從這天重新起算；adjust：微調，進度延續（舊紀錄沒有這欄，視為 new） */
  kind?: 'new' | 'adjust'
  /** 調整的依據，例如校正時用的平均攝取與體重趨勢 */
  note?: string
}

/**
 * dietDone：今天是 true 代表主動結束紀錄。過去有飲食紀錄的日子自動計入；
 * 校正前確認過的日子會留下標記，true 是確實吃這樣，false 是有漏記或重複、不納入統計。
 */
export interface DayMark {
  date: string // YYYY-MM-DD
  dietDone?: boolean
  /** 相容舊備份。未記錄的餐次不需額外標記。 */
  skippedMeals?: MealType[]
}

export const DEFAULT_SETTINGS: Settings = {
  id: 'main',
  kcalGoal: 1500,
  proteinGoal: 110,
  carbGoal: 153,
  fatGoal: 50,
  tdee: 1750,
  targetBodyFat: 27,
  weeklyWorkoutGoal: 2,
}

export const MUSCLES = ['臀部', '股四頭肌', '腿後側', '背部', '胸部', '肩部', '核心', '手臂', '小腿']

// ── 資料庫 ────────────────────────────────────────────────

export const db = new Dexie('fitness-coach') as Dexie & {
  foods: EntityTable<Food, 'id'>
  recipes: EntityTable<Recipe, 'id'>
  mealPlans: EntityTable<MealPlan, 'dayOfMonth'>
  mealLogs: EntityTable<MealLog, 'id'>
  bodyLogs: EntityTable<BodyLog, 'date'>
  exercises: EntityTable<Exercise, 'id'>
  sessions: EntityTable<WorkoutSession, 'id'>
  settings: EntityTable<Settings, 'id'>
  breakfastOptions: EntityTable<BreakfastOption, 'id'>
  cardioLogs: EntityTable<CardioLog, 'id'>
  goalHistory: EntityTable<GoalRecord, 'id'>
  dayMarks: EntityTable<DayMark, 'date'>
}

/** 有氧紀錄：與重訓分開儲存，不使用重量／組數／次數的結構 */
export interface CardioLog {
  id: number
  date: string // YYYY-MM-DD
  activity: string // CARDIO_ACTIVITIES 的 key
  minutes: number
  /** 距離；跑步機沒有另外填時，存的是速度 × 時間的估算值 */
  distanceKm?: number
  /** 機台設定：速度（km/h）、坡度（%）、阻力等級。依項目選填 */
  speedKmh?: number
  inclinePct?: number
  level?: number
  /** 主觀強度 1–10 */
  rpe?: number
  avgHr?: number
  note?: string
}

db.version(1).stores({
  foods: '++id',
  recipes: '++id',
  mealPlans: 'dayOfMonth',
  mealLogs: '++id, date',
  bodyLogs: 'date',
  exercises: '++id',
  sessions: '++id, date',
  settings: 'id',
})

// v2：固定早餐的搭配選項（蛋製品、希臘優格、水果）
db.version(2).stores({ breakfastOptions: '++id' }).upgrade((tx) => seedBreakfast(tx))

// v4：有氧紀錄
db.version(4).stores({ cardioLogs: '++id, date' })

// v6：目標歷史
db.version(6).stores({ goalHistory: '++id, date' })

// v7：每天的標記（飲食是否記完）
db.version(7).stores({ dayMarks: 'date' })

export const TABLES = [
  'foods', 'recipes', 'mealPlans', 'mealLogs', 'bodyLogs', 'exercises', 'sessions', 'settings', 'breakfastOptions', 'cardioLogs', 'goalHistory', 'dayMarks',
] as const

/** 固定早餐除了飲品之外的搭配項目，每一類當天擇一 */
export type BreakfastGroup = 'egg' | 'yogurt' | 'fruit'

export interface BreakfastOption {
  id: number
  group: BreakfastGroup
  name: string
  foodId: number
  grams: number
}

export const BREAKFAST_GROUPS: { key: BreakfastGroup; label: string }[] = [
  { key: 'egg', label: '蛋製品' },
  { key: 'yogurt', label: '希臘優格' },
  { key: 'fruit', label: '水果' },
]

// 每 100g 的估算參考值；優格請改成實際產品標示
const BREAKFAST_SEED: { group: BreakfastGroup; name: string; grams: number; food: Omit<Food, 'id'> }[] = [
  { group: 'egg', name: '水煮蛋 1 顆', grams: 50, food: { name: '水煮蛋', kcal: 155, protein: 12.6, carbs: 1.1, fat: 10.6 } },
  { group: 'egg', name: '茶葉蛋 1 顆', grams: 50, food: { name: '茶葉蛋', kcal: 150, protein: 13.0, carbs: 1.5, fat: 10.0 } },
  { group: 'yogurt', name: '無糖希臘優格 100g', grams: 100, food: { name: '無糖希臘優格（脫脂）', kcal: 59, protein: 10.3, carbs: 3.6, fat: 0.4 } },
  { group: 'fruit', name: '奇異果 1 顆', grams: 100, food: { name: '奇異果', kcal: 61, protein: 1.1, carbs: 14.7, fat: 0.5 } },
  { group: 'fruit', name: '芭樂 半顆', grams: 150, food: { name: '芭樂', kcal: 38, protein: 0.7, carbs: 9.8, fat: 0.1 } },
  { group: 'fruit', name: '蘋果 小型 1 顆', grams: 150, food: { name: '蘋果', kcal: 52, protein: 0.3, carbs: 13.8, fat: 0.2 } },
  { group: 'fruit', name: '藍莓 100g', grams: 100, food: { name: '藍莓', kcal: 57, protein: 0.7, carbs: 14.5, fat: 0.3 } },
  { group: 'fruit', name: '香蕉 1 根', grams: 100, food: { name: '香蕉', kcal: 89, protein: 1.1, carbs: 22.8, fat: 0.3 } },
]

/** 新資料庫（populate）與既有資料庫升級（v2 upgrade）共用 */
function seedBreakfast(tx: Transaction) {
  return tx
    .table('foods')
    .bulkAdd(BREAKFAST_SEED.map((s) => s.food), { allKeys: true })
    .then((ids) =>
      tx.table('breakfastOptions').bulkAdd(
        BREAKFAST_SEED.map((s, i) => ({ group: s.group, name: s.name, grams: s.grams, foodId: ids[i] as number })),
      ),
    )
}

// ── 初始資料 ──────────────────────────────────────────────

const OAT = 1, SOY = 2, SESAME = 3, GOJI = 4, QUINOA = 5, PUMPKIN = 6, JOB = 7, DATE = 8, MILLET = 9, WHEY = 10

const WHEY_NUTRITION: Omit<Food, 'id'> = {
  name: '豐力富分離乳清蛋白粉（無糖原味）',
  unit: 'g',
  kcal: 384,
  protein: 94,
  carbs: 0,
  fat: 0.9,
}

// 更新共用食材，沿用原本的 ID 與食譜用量。飲食日誌保存的是記錄當下的營養快照。
db.version(8).stores({}).upgrade(async (tx) => {
  const foods = tx.table<Food, number>('foods')
  const whey = await foods.get(WHEY)
  if (whey?.name === '分離乳清' || whey?.name === WHEY_NUTRITION.name) {
    await foods.update(WHEY, WHEY_NUTRITION)
  }
})

// v9：舊版把沒填的營養素存成 0，改成不存（未知）
db.version(9).stores({}).upgrade((tx) =>
  tx.table<MealLog, number>('mealLogs').toCollection().modify((l) => clearLegacyBlank(l)),
)

/** 舊紀錄的「三大營養素全是 0」改回未填；資料庫升級與匯入舊備份共用 */
export function clearLegacyBlank(l: MealLog): void {
  if (!isLegacyBlank(l)) return
  delete l.protein
  delete l.carbs
  delete l.fat
}

// 每 100g 乾重的估算參考值；乳清請到「飲食 → 食材」改成實際產品標示
const SEED_FOODS: Food[] = [
  { id: OAT, name: '燕麥', kcal: 389, protein: 16.9, carbs: 66.3, fat: 6.9 },
  { id: SOY, name: '黃豆', kcal: 446, protein: 36.5, carbs: 30.2, fat: 19.9 },
  { id: SESAME, name: '芝麻', kcal: 573, protein: 17.7, carbs: 23.4, fat: 49.7 },
  { id: GOJI, name: '枸杞', kcal: 349, protein: 14.3, carbs: 77.1, fat: 0.4 },
  { id: QUINOA, name: '藜麥', kcal: 368, protein: 14.1, carbs: 64.2, fat: 6.1 },
  { id: PUMPKIN, name: '南瓜子', kcal: 559, protein: 30.2, carbs: 10.7, fat: 49.1 },
  { id: JOB, name: '大薏仁', kcal: 378, protein: 13.5, carbs: 66.0, fat: 7.4 },
  { id: DATE, name: '紅棗', kcal: 287, protein: 3.7, carbs: 73.6, fat: 1.1 },
  { id: MILLET, name: '小米', kcal: 378, protein: 11.0, carbs: 72.8, fat: 4.2 },
  { id: WHEY, ...WHEY_NUTRITION },
]

type Row = [number, number][]

const FIRST_TEN: Row[] = [
  [[OAT, 20], [SOY, 15], [SESAME, 5], [GOJI, 3]],
  [[QUINOA, 20], [SOY, 15], [PUMPKIN, 6]],
  [[JOB, 20], [OAT, 15], [SESAME, 5], [DATE, 5]],
  [[MILLET, 20], [SOY, 15], [PUMPKIN, 6]],
  [[OAT, 20], [QUINOA, 15], [SESAME, 5]],
  [[OAT, 15], [JOB, 20], [SOY, 15]],
  [[MILLET, 20], [QUINOA, 15], [GOJI, 5]],
  [[OAT, 20], [SOY, 15], [PUMPKIN, 6]],
  [[QUINOA, 20], [SESAME, 6], [DATE, 5]],
  [[OAT, 20], [MILLET, 15], [SOY, 10]],
]

const LAST_TEN: Row[] = [
  [[OAT, 20], [QUINOA, 15], [PUMPKIN, 6]],
  [[JOB, 20], [SESAME, 5], [SOY, 15]],
  [[MILLET, 20], [OAT, 15], [PUMPKIN, 6]],
  [[QUINOA, 20], [SOY, 15], [DATE, 5]],
  [[OAT, 20], [JOB, 15], [SESAME, 5]],
  [[MILLET, 20], [QUINOA, 15], [SOY, 10]],
  [[OAT, 20], [SOY, 15], [GOJI, 5]],
  [[QUINOA, 20], [SESAME, 6], [PUMPKIN, 5]],
  [[OAT, 15], [JOB, 20], [SOY, 10]],
  [[OAT, 20], [QUINOA, 15], [SOY, 15]],
]

// 第 11–20 天與第 1–10 天相同
const THIRTY_DAYS: Row[] = [...FIRST_TEN, ...FIRST_TEN, ...LAST_TEN]

const SEED_EXERCISES: Omit<Exercise, 'id'>[] = [
  { name: '臀推', nameEn: 'Hip Thrust', muscle: '臀部' },
  { name: '保加利亞分腿蹲', nameEn: 'Bulgarian Split Squat', muscle: '臀部' },
  { name: '深蹲', nameEn: 'Squat', muscle: '股四頭肌' },
  { name: '腿推', nameEn: 'Leg Press', muscle: '股四頭肌' },
  { name: '高腳杯深蹲', nameEn: 'Goblet Squat', muscle: '股四頭肌' },
  { name: '羅馬尼亞硬舉', nameEn: 'Romanian Deadlift', muscle: '腿後側' },
  { name: '腿後勾', nameEn: 'Leg Curl', muscle: '腿後側' },
  { name: '滑輪下拉', nameEn: 'Lat Pulldown', muscle: '背部' },
  { name: '坐姿划船', nameEn: 'Seated Cable Row', muscle: '背部' },
  { name: '機械式胸推', nameEn: 'Machine Chest Press', muscle: '胸部' },
  { name: '啞鈴臥推', nameEn: 'Dumbbell Bench Press', muscle: '胸部' },
  { name: '上斜胸推', nameEn: 'Incline Press', muscle: '胸部' },
  { name: '啞鈴肩推', nameEn: 'Dumbbell Shoulder Press', muscle: '肩部' },
  { name: '啞鈴側平舉', nameEn: 'Lateral Raise', muscle: '肩部' },
  { name: '棒式', nameEn: 'Plank', muscle: '核心', timed: true },
  { name: '捲腹', nameEn: 'Crunch', muscle: '核心' },
  { name: '死蟲式', nameEn: 'Dead Bug', muscle: '核心' },
  { name: '二頭彎舉', nameEn: 'Biceps Curl', muscle: '手臂' },
  { name: '三頭下壓', nameEn: 'Triceps Pushdown', muscle: '手臂' },
]

/** 內建動作 → Free Exercise DB 的動作編號（示範圖片資料夾） */
const SEED_MEDIA: Record<string, string> = {
  臀推: 'Barbell_Hip_Thrust',
  保加利亞分腿蹲: 'Split_Squat_with_Dumbbells',
  深蹲: 'Barbell_Squat',
  腿推: 'Leg_Press',
  高腳杯深蹲: 'Goblet_Squat',
  羅馬尼亞硬舉: 'Romanian_Deadlift',
  腿後勾: 'Lying_Leg_Curls',
  滑輪下拉: 'Wide-Grip_Lat_Pulldown',
  坐姿划船: 'Seated_Cable_Rows',
  機械式胸推: 'Machine_Bench_Press',
  啞鈴臥推: 'Dumbbell_Bench_Press',
  上斜胸推: 'Incline_Dumbbell_Press',
  啞鈴肩推: 'Dumbbell_Shoulder_Press',
  啞鈴側平舉: 'Side_Lateral_Raise',
  棒式: 'Plank',
  捲腹: 'Crunches',
  死蟲式: 'Dead_Bug',
  二頭彎舉: 'Dumbbell_Bicep_Curl',
  三頭下壓: 'Triceps_Pushdown',
}

// v5：既有動作依名稱連結示範圖片（已設定過的不覆蓋）
db.version(5).stores({}).upgrade(async (tx) => {
  const table = tx.table('exercises')
  const existing: Exercise[] = await table.toArray()
  for (const e of existing) {
    if (!e.media && SEED_MEDIA[e.name]) await table.update(e.id, { media: SEED_MEDIA[e.name] })
  }
})

// v3：動作補上英文名稱，並加入課表範本用到的新動作（既有資料以名稱比對，不覆蓋使用者改過的內容）
db.version(3).stores({}).upgrade(async (tx) => {
  const table = tx.table('exercises')
  const existing: Exercise[] = await table.toArray()
  for (const seed of SEED_EXERCISES) {
    const found = existing.find((e) => e.name === seed.name)
    if (!found) await table.add(seed)
    else if (!found.nameEn) await table.update(found.id, { nameEn: seed.nameEn })
  }
})

db.on('populate', (tx) => {
  tx.table('foods').bulkAdd(SEED_FOODS)
  seedBreakfast(tx)
  tx.table('recipes').bulkAdd(
    THIRTY_DAYS.map((row, i) => ({
      id: i + 1,
      name: `Day ${i + 1} 五穀高蛋白飲`,
      items: [...row, [WHEY, 24]].map(([foodId, grams]) => ({ foodId, grams })),
    })),
  )
  tx.table('mealPlans').bulkAdd(THIRTY_DAYS.map((_, i) => ({ dayOfMonth: i + 1, recipeId: i + 1 })))
  tx.table('exercises').bulkAdd(SEED_EXERCISES.map((e) => ({ ...e, media: SEED_MEDIA[e.name] })))
  tx.table('settings').add(DEFAULT_SETTINGS)
})
