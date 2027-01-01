import { currentMeal, MEAL_LABEL, type MealDraftInfo, type MealIntent } from './mealDrafts'
import { isSauceName } from './aiImport'
import { dailyBalance, gramsLeft } from './balance'
import type { MealLog, Settings } from './db'
import { hasMacroGap, logName } from './nutrition'
import type { Verdict } from './review'
import type { TodayWorkout } from './workout'

/** 按下行動按鈕要去哪裡：換頁，或捲到首頁上的某一塊 */
export type CoachGo =
  | { tab: 'diet' | 'training' | 'body'; param?: string; meal?: MealIntent }
  | { scroll: 'weekly-review' | 'breakfast-card' }

export interface CoachTip {
  key: string
  title: string
  message: string
  /** 補充說明；點小芽時接在 message 後面出現 */
  more?: string
  action: string
  go: CoachGo
}

export interface CoachInput {
  draft?: MealDraftInfo
  settings: Settings
  logs: MealLog[]
  workout: TodayWorkout
  /** 含今天在內近 7 天的重訓天數 */
  strengthDays: number
  /** 固定早餐還沒記錄、也沒取消勾選的項目數 */
  breakfastPending: number
  dayDone: boolean
  weighedToday: boolean
  /** 體態重組期間，超過一週沒有量腰圍 */
  waistDue: boolean
  verdict: Verdict
}

const REVIEW: CoachGo = { scroll: 'weekly-review' }
const MAX_TIPS = 4

// 舊版匯入未分類的淋醬可能已存成 main，只降低提示順位，保留原始數值與缺漏。
const isSauce = (row: MealLog) => row.kind === 'sauce' || isSauceName(row.name)
export function firstGap(logs: MealLog[]) {
  return logs.find(row => hasMacroGap(row) && !isSauce(row)) ?? logs.find(hasMacroGap)
}

/** 每週回顧的結論裡，需要留意或值得一提的；資料不足的那幾種不在這裡，另外處理 */
const VERDICT_TIPS: Partial<Record<Verdict, Omit<CoachTip, 'key' | 'action' | 'go'>>> = {
  'below-target': { title: '這週低於目標', message: '紀錄中的平均熱量偏低。先核對份量與漏記的餐點，再看趨勢。' },
  'slow-intake': { title: '先拉回目標就好', message: '這週吃得比目標多一些，先拉回來就好。', more: '不需要改計畫，也不用補償性少吃。' },
  'slow-tdee': { title: '先別急著少吃', message: '體重走勢和預期不太一樣，先別急著少吃。', more: '可能是每日消耗估得不準，回顧裡有說明下一步。' },
  drifting: { title: '體重還在變動', message: '維持階段的體重還在變動，回顧裡有說明下一步。' },
  recomp: { title: '方向是對的', message: '體重持平，但腰圍在縮小，方向是對的。', more: '有在重訓時，體重不一定跟著掉。先維持現狀。' },
  'on-track': { title: '照計畫進行中', message: '這週照計畫進行，維持現在的方式就好。', more: '不需要調整也是一種好結果。' },
  'recomp-improving': { title: '體態在改善', message: '腰圍在縮小，肌力也維持住了，方向是對的。', more: '體重沒有下降也沒關係，照現在的方式就好。' },
  'recomp-training': { title: '訓練有進步', message: '腰圍穩定、肌力在上升，照計畫繼續。' },
  'recomp-check': { title: '先看一下狀況', message: '最近的腰圍或肌力和目標方向不同，回顧裡有說明先檢查什麼。', more: '不用急著少吃。' },
  stable: { title: '體重很穩定', message: '維持階段運作正常，照現在的方式就好。' },
}

/**
 * 小芽的提示，依優先順序排列；第一個是主要提示，其餘點小芽時依序出現。
 * 原則：做到一半的事先做完 → 安全警訊 → 缺的紀錄 → 今天接下來的事 → 今日總結 → 每週結論。
 * 已經完成的事不會列進來。
 */
export function coachTips(i: CoachInput): CoachTip[] {
  const tips: CoachTip[] = []
  const has = (meal: MealLog['meal']) => i.logs.some((l) => l.meal === meal)
  const trained = i.workout.status === 'done'

  if (i.workout.status === 'active') {
    tips.push({
      key: 'workout', title: '訓練進行中', message: `已完成 ${i.workout.done} / ${i.workout.total} 組，準備好就接著練。`,
      more: '不想練完也沒關係，到訓練頁按「就練到這裡」。', action: '繼續訓練', go: { tab: 'training', param: 'continue' },
    })
  }

  // 安全警訊排在一般提醒前面，不會被當天的待辦蓋掉
  if (i.verdict === 'too-fast') {
    tips.push({
      key: 'too-fast', title: '我們放慢一點', message: '這幾週體重掉得偏快，先別再少吃。',
      more: '減太快比較容易流失肌肉，也難長期維持。', action: '看每週回顧', go: REVIEW,
    })
  }

  if (i.draft) {
    const { meal, detail, intent, id } = i.draft
    tips.push({
      key: 'draft:' + id, title: MEAL_LABEL[meal] + '草稿還沒儲存',
      message: detail + '，儲存後才會更新今天的紀錄。',
      action: '繼續編輯' + MEAL_LABEL[meal], go: { tab: 'diet', meal: intent },
    })
  }

  if (!i.draft && !i.dayDone && !i.logs.length) {
    if (i.breakfastPending > 0 && currentMeal() === 'breakfast') {
      tips.push({
        key: 'breakfast', title: '早餐吃了嗎？', message: `今天的固定早餐有 ${i.breakfastPending} 項，吃了就按一下記錄。`,
        more: '吃了哪些就勾哪些，按下記錄才會計入今天的營養。', action: '記錄早餐', go: { scroll: 'breakfast-card' },
      })
    } else {
      tips.push({
        key: 'first-meal', title: '先記下今天的一餐', message: '從最容易記得的那餐開始，不用一次填完。', action: '記錄一餐', go: { tab: 'diet', meal: { add: currentMeal() } },
      })
    }
  }

  const gaps = i.logs.filter(hasMacroGap)
  const gap = firstGap(gaps)
  const fill: CoachGo = { tab: 'diet', meal: gap ? { editId: gap.id } : undefined }
  if (gap && !isSauce(gap) && !i.dayDone) {
    const dish = gap.dishName && gap.dishName !== gap.name ? `「${gap.dishName}」的` : ''
    tips.push({
      key: 'gap', title: '有餐點沒填完', message: `有 ${gaps.length} 筆營養資料待補，先補${dish}「${logName(gap)}」。`,
      more: '按「去補填」可直接編輯缺少的欄位。不確定的數值可以先留空。', action: '去補填', go: fill,
    })
  }

  if (i.verdict === 'reached') {
    tips.push({
      key: 'reached', title: '到達目標了！', message: '7 日平均體重已經到目標，可以考慮轉為維持。',
      more: '維持階段把熱量調回每日消耗，確認後才會套用。', action: '看每週回顧', go: REVIEW,
    })
  }

  // 飲食已經收尾的日子多半也準備休息了，不再催訓練
  if (i.workout.status === 'none' && !i.dayDone && i.strengthDays < i.settings.weeklyWorkoutGoal) {
    tips.push({
      key: 'train', title: '今天想動一動嗎？', message: `近 7 天肌力 ${i.strengthDays} / ${i.settings.weeklyWorkoutGoal} 天，今天想練嗎？`,
      more: '時間不多或比較累，推薦課表可以選減量。', action: '排今天的課表', go: { tab: 'training', param: 'recommend' },
    })
  }

  if (!i.draft && !i.dayDone && has('dinner')) {
    tips.push({
      key: 'close', title: '今天都吃完了嗎？', message: '今天的餐點都記下來了，就可以按「已記完」。',
      action: '去確認', go: { tab: 'diet', meal: { confirm: true } },
    })
  } else if (!i.dayDone && trained) {
    tips.push({
      key: 'trained', title: '練完了！', message: `今天做了 ${i.workout.sets} 組。`,
      action: '查看飲食', go: { tab: 'diet' },
    })
  }

  if (i.dayDone && i.logs.length > 0) {
    const left = dailyBalance(i.settings, i.logs).protein
    const facts = [
      trained && `練了 ${i.workout.sets} 組`,
      left == null ? '蛋白質尚無法判斷' : left <= 0 ? '蛋白質達標' : `蛋白質還差 ${gramsLeft(left)}`,
      gap && `${gaps.length} 筆營養資料待補`,
    ].filter(Boolean).join('、')
    tips.push({
      key: 'summary', title: '今天的飲食已確認', message: `${facts}。`,
      more: gap ? '確認的是餐點都已記錄。補填營養素後，就能更新營養進度。' : i.verdict === 'need-diet' ? '累積 4 天飲食紀錄，就能看出一週的狀況。' : undefined,
      action: gap && !isSauce(gap) ? '去補填' : '看每週回顧', go: gap && !isSauce(gap) ? fill : REVIEW,
    })
  }

  if (i.verdict === 'need-weight' && !i.weighedToday) {
    tips.push({
      key: 'weight', title: '量一次體重吧', message: '體重紀錄再多幾筆，我才看得出趨勢。',
      more: '固定在早上起床後量，數字比較穩定。', action: '記錄體態', go: { tab: 'body', param: 'measure' },
    })
  }

  if (i.waistDue) {
    tips.push({
      key: 'waist', title: '量一次腰圍吧', message: '體態重組主要看腰圍，每週量一次就夠了。',
      more: '固定在早上、同一個位置量，前後才好比較。', action: '記錄腰圍', go: { tab: 'body', param: 'measure' },
    })
  }

  const v = VERDICT_TIPS[i.verdict]
  if (v) tips.push({ key: i.verdict, ...v, action: '看每週回顧', go: REVIEW })

  // 若只有醬料缺值，保留補填入口，不搶先蓋過訓練或回顧。
  if (!i.dayDone && gap && isSauce(gap)) {
    if (!tips.length) tips.push({ key: 'today', title: '今天的飲食進度', message: '營養進度已更新，可以繼續記錄下一餐。', action: '記錄一餐', go: { tab: 'diet', meal: { add: currentMeal() } } })
    tips.push({
      key: 'sauce', title: '醬料有待補資料', message: `「${logName(gap)}」缺少營養資料，可以稍後補填。`,
      action: '去補填', go: fill,
    })
  }

  if (!tips.length) {
    tips.push({ key: 'rest', title: '今天的紀錄', message: '今天的紀錄都在這裡，做得很踏實。', action: '查看飲食', go: { tab: 'diet' } })
  }
  return tips.slice(0, MAX_TIPS)
}
