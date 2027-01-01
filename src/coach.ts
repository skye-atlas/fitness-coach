import { currentMeal, type MealIntent } from './mealDrafts'
import { MIN_MEAL_KCAL, gramsLeft, type Budget } from './budget'
import type { MealLog, MealType, Settings } from './db'
import { hasMacroGap, logName, r0 } from './nutrition'
import type { Verdict } from './review'
import type { TodayWorkout } from './workout'

/** 按下行動按鈕要去哪裡：換頁，或捲到首頁上的某一塊 */
export type CoachGo =
  | { tab: 'diet' | 'training' | 'body'; param?: string; meal?: MealIntent }
  | { scroll: 'weekly-review' | 'breakfast-card' | 'day-confirm' }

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
  settings: Settings
  logs: MealLog[]
  workout: TodayWorkout
  /** 含今天在內近 7 天的重訓天數 */
  strengthDays: number
  budget: Budget
  /** 固定早餐還沒記錄、也沒取消勾選的項目數 */
  breakfastPending: number
  dayDone: boolean
  /** 昨天有飲食紀錄，但還沒回答是否記完 */
  yesterdayPending: boolean
  weighedToday: boolean
  verdict: Verdict
}

const REVIEW: CoachGo = { scroll: 'weekly-review' }
const MAX_TIPS = 4

/** 預設新增當前餐次；如果已標明沒吃，優先選下一餐。 */
export function nextRecordMeal(skippedMeals: MealType[]) {
  const order: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack']
  const at = order.indexOf(currentMeal())
  return [...order.slice(at), ...order.slice(0, at)].find(meal => !skippedMeals.includes(meal))
}

/** 每週回顧的結論裡，需要留意或值得一提的；資料不足的那幾種不在這裡，另外處理 */
const VERDICT_TIPS: Partial<Record<Verdict, Omit<CoachTip, 'key' | 'action' | 'go'>>> = {
  'below-target': { title: '這週低於目標', message: '已確認的平均熱量偏低。先核對份量與漏記的餐點，再看趨勢。' },
  'slow-intake': { title: '先拉回目標就好', message: '這週吃得比目標多一些，先拉回來就好。', more: '不需要改計畫，也不用補償性少吃。' },
  'slow-tdee': { title: '先別急著少吃', message: '體重走勢和預期不太一樣，先別急著少吃。', more: '可能是每日消耗估得不準，回顧裡有說明下一步。' },
  drifting: { title: '體重還在變動', message: '維持階段的體重還在變動，回顧裡有說明下一步。' },
  recomp: { title: '方向是對的', message: '體重持平，但腰圍在縮小，方向是對的。', more: '有在重訓時，體重不一定跟著掉。先維持現狀。' },
  'on-track': { title: '照計畫進行中', message: '這週照計畫進行，維持現在的方式就好。', more: '不需要調整也是一種好結果。' },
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

  if (i.yesterdayPending) {
    tips.push({
      key: 'yesterday', title: '昨天記完了嗎？', message: '確認過的日子，我才能放進回顧裡。', action: '去確認', go: { scroll: 'day-confirm' },
    })
  }

  if (!i.dayDone) {
    const nextMeal = nextRecordMeal(i.budget.skippedMeals)
    if (!has('breakfast') && i.breakfastPending > 0) {
      tips.push({
        key: 'breakfast', title: '早餐吃了嗎？', message: `今天的固定早餐有 ${i.breakfastPending} 項，吃了就按一下記錄。`,
        more: '吃了哪些就勾哪些，按下記錄才會計入今天的營養。', action: '記錄早餐', go: { scroll: 'breakfast-card' },
      })
    } else if (!i.logs.length && nextMeal) {
      tips.push({
        key: 'first-meal', title: '先記下今天的一餐', message: '從最容易記得的那餐開始，不用一次填完。', action: '記錄一餐', go: { tab: 'diet', meal: { add: nextMeal } },
      })
    }
  }

  const gaps = i.logs.filter(hasMacroGap)
  const gap = gaps[0]
  const fill: CoachGo = { tab: 'diet', meal: gap ? { editId: gap.id } : undefined }
  if (gap && !i.dayDone) {
    const dish = gap.dishName && gap.dishName !== gap.name ? `「${gap.dishName}」的` : ''
    tips.push({
      key: 'gap', title: '有餐點沒填完', message: `有 ${gaps.length} 筆營養資料待補，先補${dish}「${logName(gap)}」。`,
      more: '不確定的話，可以用 AI 匯入估算。', action: '去補填', go: fill,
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

  if (!i.dayDone && i.logs.length > 0) {
    const names = i.budget.meals.map((m) => (m === 'lunch' ? '午餐' : '晚餐'))
    if (names.length) {
      const per = i.budget.perMeal
      const protein = !gap && per?.protein && per.protein > 0
        ? `、蛋白質 ${gramsLeft(per.protein)}` : ''
      const amount = i.budget.kcal < 0
        ? '今天的熱量已超出目標，先看整週趨勢。'
        : gap ? '還有營養資料待補，先把下一餐記下來。'
        : per && per.kcal >= MIN_MEAL_KCAL
          ? `${names.length > 1 ? '午、晚餐平均各' : names[0]}約 ${r0(per.kcal)} kcal${protein}。`
          : `${names[0]}照常記錄就好，留意整週的平均。`
      tips.push({
        key: 'meal', title: trained ? '練完了，好好吃飯' : `接下來是${names[0]}`, message: `${trained ? `今天做了 ${i.workout.sets} 組。` : ''}${amount}`,
        action: `記錄${names[0]}`, go: { tab: 'diet', meal: { add: i.budget.meals[0] } },
      })
    } else {
      tips.push({
        key: 'close', title: '今天都吃完了嗎？', message: '確認今天吃的都記下來了，再按「已記完」。',
        more: '確認過的日子才會計入每週回顧。', action: '去確認', go: { tab: 'diet', meal: { confirm: true } },
      })
    }
  }

  if (i.dayDone && i.logs.length > 0) {
    const left = i.budget.actualProteinLeft
    const facts = [
      trained && `練了 ${i.workout.sets} 組`,
      left == null ? '蛋白質尚無法判斷' : left <= 0 ? '蛋白質達標' : `蛋白質還差 ${gramsLeft(left)}`,
      gap && `${gaps.length} 筆營養資料待補`,
    ].filter(Boolean).join('、')
    tips.push({
      key: 'summary', title: '今天的飲食已確認', message: `${facts}。`,
      more: gap ? '確認的是餐點都已記錄。補填營養素後，就能更新營養進度。' : i.verdict === 'need-diet' ? '累積 4 天確認過的飲食紀錄，就能看出一週的狀況。' : undefined,
      action: gap ? '去補填' : '看每週回顧', go: gap ? fill : REVIEW,
    })
  }

  if (i.verdict === 'need-weight' && !i.weighedToday) {
    tips.push({
      key: 'weight', title: '量一次體重吧', message: '體重紀錄再多幾筆，我才看得出趨勢。',
      more: '固定在早上起床後量，數字比較穩定。', action: '記錄體態', go: { tab: 'body', param: 'measure' },
    })
  }

  const v = VERDICT_TIPS[i.verdict]
  if (v) tips.push({ key: i.verdict, ...v, action: '看每週回顧', go: REVIEW })

  if (!tips.length) {
    tips.push({ key: 'rest', title: '今天的紀錄', message: '今天的紀錄都在這裡，做得很踏實。', action: '查看飲食', go: { tab: 'diet' } })
  }
  return tips.slice(0, MAX_TIPS)
}
