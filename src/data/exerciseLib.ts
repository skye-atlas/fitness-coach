import aliases from './aliases.json'
import curated from './curated.json'
import extra from './extra.json'
import names from './names.json'
import nonStrength from './nonStrength.json'

/** Free Exercise DB 的原始動作資料格式（不修改，補充資料另放在本檔與 curated.json） */
export interface LibExercise {
  id: string
  name: string
  force: string | null
  level: string
  mechanic: string | null
  equipment: string | null
  primaryMuscles: string[]
  secondaryMuscles: string[]
  instructions: string[]
  category: string
  images: string[]
  /** 補充動作的圖片出處（來源資料庫沒有、另外補進來的動作才有） */
  /** 計時動作：每組記秒數、不記重量 */
  timed?: boolean
  /** 示範圖只有一張（靜態動作），不輪播 */
  singleFrame?: boolean
  /** 示範圖的補充說明（例如借用相近動作的照片） */
  imageNote?: string
  /** credit.permission 為 true：不是開放授權，是經權利人同意使用的照片 */
  credit?: { source: string; url: string; author?: string; license?: string; licenseUrl?: string; permission?: boolean }
}

export const SOURCE = {
  name: 'Free Exercise DB',
  url: 'https://github.com/yuhonas/free-exercise-db',
  commit: 'c1909770434fa72c855a81faf0b5a65d6372da56',
  license: 'Unlicense',
}

/** 精選動作：常見、中文名稱經人工對照，完整示範圖已下載到 public/exercises/（可離線） */
export const CURATED: Record<string, string> = curated

/** 其餘動作的中文名稱：依英文原名翻譯、未逐一人工校對，所以介面上一律同時顯示英文原名 */
const NAMES: Record<string, string> = names

/** 來源資料庫沒有、另外補進來的動作（圖片已放在 public/exercises/，出處見各筆的 credit 與 SOURCE.md） */
const EXTRA = extra as (LibExercise & { zh: string })[]
/** 示範圖只有一張的動作 */
export const SINGLE_FRAME = new Set(EXTRA.filter((e) => e.singleFrame).map((e) => e.id))
const EXTRA_NAMES: Record<string, string> = Object.fromEntries(EXTRA.map((e) => [e.id, e.zh]))

/** 搜尋用的別名：健身房或其他來源常用、但和動作庫名稱不同的說法 */
const ALIASES: Record<string, string[]> = aliases
/** 同義詞：文字裡出現左邊任一個詞，就當成也寫了其他幾個 */
const SYNONYMS: string[][] = [
  ['抗力球', '瑜珈球', '瑜伽球'],
  ['機械式', '器械', '機器'],
  ['槓片式', '槓桿式'],
  ['棒式', '平板支撐'],
  ['舉腿', '抬腿'],
]

/**
 * 組出搜尋要比對的文字：名稱以外，加上別名和同義詞（全部轉小寫）。
 * @param media 動作庫的動作 id（我的動作存的是 media）
 */
export function searchText(media: string | undefined, ...texts: (string | undefined)[]): string {
  let s = [...texts, ...(media ? (ALIASES[media] ?? []) : [])].filter(Boolean).join(' ').toLowerCase()
  for (const group of SYNONYMS) if (group.some((w) => s.includes(w))) s += ' ' + group.join(' ')
  return s
}

/** 動作的中文名稱；查不到時回傳 undefined */
export const zhName = (id: string): string | undefined => CURATED[id] ?? NAMES[id] ?? EXTRA_NAMES[id]

/** 伸展與有氧類動作：可以加入、可以記錄，但不會被排進重訓的推薦課表 */
export const NON_STRENGTH: ReadonlySet<string> = new Set(nonStrength)

/** 原始資料的 17 種肌群 → App 的肌群分類 */
export const MUSCLE_ZH: Record<string, string> = {
  glutes: '臀部',
  abductors: '臀部',
  adductors: '臀部',
  quadriceps: '股四頭肌',
  hamstrings: '腿後側',
  calves: '小腿',
  lats: '背部',
  'middle back': '背部',
  'lower back': '背部',
  traps: '背部',
  chest: '胸部',
  shoulders: '肩部',
  neck: '肩部',
  abdominals: '核心',
  biceps: '手臂',
  triceps: '手臂',
  forearms: '手臂',
}

export const EQUIPMENT_ZH: Record<string, string> = {
  machine: '機械式器材',
  cable: '滑輪',
  dumbbell: '啞鈴',
  barbell: '槓鈴',
  'body only': '徒手',
  kettlebells: '壺鈴',
  bands: '彈力帶',
  'exercise ball': '抗力球',
  'medicine ball': '藥球',
  'e-z curl bar': 'EZ 槓',
  'foam roll': '滾筒',
  other: '其他',
}

export const LEVEL_ZH: Record<string, string> = { beginner: '初階', intermediate: '中階', expert: '進階' }

export const CATEGORY_ZH: Record<string, string> = {
  strength: '肌力',
  stretching: '伸展',
  plyometrics: '增強式',
  powerlifting: '健力',
  'olympic weightlifting': '舉重',
  strongman: '大力士',
  cardio: '有氧',
}

export const muscleOf = (e: LibExercise) => MUSCLE_ZH[e.primaryMuscles[0]] ?? '核心'
export const equipmentOf = (e: LibExercise) => (e.equipment ? (EQUIPMENT_ZH[e.equipment] ?? e.equipment) : '未標示')

// 路徑一律接在 BASE_URL 後面，App 放在網址根目錄或子路徑（例如 GitHub Pages）都能運作
/** 示範圖片：先找本機檔案，沒有時改用來源 repository 固定版本的圖片 */
export const localImage = (id: string, i: number) => `${import.meta.env.BASE_URL}exercises/${id}/${i}.jpg`
/** 小縮圖（320×240 WebP），全部動作都有，放在 App 裡；來源沒有照片的少數動作會載入失敗，由畫面顯示替代圖 */
export const thumbImage = (id: string) => `${import.meta.env.BASE_URL}exercises/thumbs/${id}.webp`
export const remoteImage = (id: string, i: number) =>
  `https://raw.githubusercontent.com/yuhonas/free-exercise-db/${SOURCE.commit}/exercises/${id}/${i}.jpg`

let cache: Promise<LibExercise[]> | null = null

/** 完整動作資料約 1 MB，第一次打開動作庫時才載入 */
export function loadLibrary(): Promise<LibExercise[]> {
  cache ??= fetch(`${import.meta.env.BASE_URL}exercises/exercises.json`).then((r) => {
    if (!r.ok) throw new Error(`載入動作資料失敗（${r.status}）`)
    return r.json() as Promise<LibExercise[]>
  }).then((list) => [...list, ...EXTRA])
  cache.catch(() => { cache = null })
  return cache
}
