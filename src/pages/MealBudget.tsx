import { useLiveQuery } from 'dexie-react-hooks'
import type { Breakfast } from '../breakfast'
import { MIN_MEAL_KCAL, gramsLeft, mealBudget, proteinText } from '../budget'
import { db, type MealLog } from '../db'
import type { DayGoals } from '../goals'
import { r0 } from '../nutrition'

const LABEL = { lunch: '午餐', dinner: '晚餐' } as const
const WEEKLY = '正常吃就好，看整週平均，不用刻意少吃補回來。'

/** 今天午晚餐還有多少額度；首頁和飲食日誌共用。標記「已記完」之後就不顯示 */
export default function MealBudget({ today, goals, logs, breakfast }: { today: string; goals: DayGoals; logs: MealLog[]; breakfast: Breakfast }) {
  // 讀取中是 undefined、沒有標記是 null，讀完才顯示，避免畫面閃一下
  const mark = useLiveQuery(async () => (await db.dayMarks.get(today)) ?? null, [today])
  if (!breakfast.ready || mark === undefined || mark?.dietDone) return null

  const b = mealBudget(goals, logs, breakfast.pending)
  const names = b.meals.map((m) => LABEL[m])
  const title = names.length ? `${names.join('、')}額度` : '今天剩餘額度'

  return (
    <section className="meal-budget" aria-label={title}>
      <h3>{title}</h3>
      {b.kcal <= 0 ? (
        <p>{b.kcal < -0.5 ? `${b.reservedKcal > 0 ? '加上早餐，' : ''}已超過今天目標 ${r0(-b.kcal)} kcal。` : '今天的熱量已經到目標。'}{WEEKLY}</p>
      ) : (
        <>
          <p className="meal-budget-main">
            <strong>{r0(b.kcal)} kcal</strong>
            {b.protein != null && <strong>{proteinText(b.protein, b.actualProteinLeft)}</strong>}
          </p>
          {b.perMeal && b.meals.length > 1 && (
            <p>平均一餐約 {r0(b.perMeal.kcal)} kcal{b.perMeal.protein ? `、蛋白質 ${gramsLeft(b.perMeal.protein)}` : ''}。</p>
          )}
          {b.perMeal && b.perMeal.kcal < MIN_MEAL_KCAL && <p>剩下的額度偏少，{WEEKLY}</p>}
        </>
      )}
      {b.protein == null && <p className="note">有餐點沒填蛋白質，補填後才能算蛋白質額度。</p>}
      {breakfast.pending.length > 0 && (
        <p className="note">
          已先扣掉還沒記錄的固定早餐 {r0(b.reservedKcal)} kcal（{breakfast.pending.length} 項）。{b.actualProteinLeft != null && b.actualProteinLeft > 0 && <>依已記錄的餐點，蛋白質還差 {gramsLeft(b.actualProteinLeft)}。</>}
          <button type="button" className="btn small" onClick={breakfast.releasePending}>取消早餐預留</button>
        </p>
      )}
    </section>
  )
}
