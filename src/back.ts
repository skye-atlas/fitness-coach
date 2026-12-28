import { useEffect, useRef } from 'react'

/**
 * 返回手勢與返回鍵。
 *
 * App 的頁面切換原本只是畫面狀態，瀏覽器不知道「上一頁」是什麼，所以 iPhone 從螢幕邊緣滑動、
 * Android 的返回鍵都沒有作用（或直接離開 App）。這裡把每次切換分頁、每個打開的子畫面
 * 都記進瀏覽紀錄，系統的返回動作就會回到上一個畫面。
 *
 * - 分頁：由 App 在切換時 pushState，返回時交給 setRootHandler 註冊的函式處理。
 * - 子畫面（訓練模式、動作詳情、新增餐點等）：用 useBackClose，返回時只關最上層那一個。
 */

interface Layer { close: () => void }

/** 目前打開的子畫面，最後一個在最上層 */
const stack: Layer[] = []
/** 由程式自己呼叫 history.back() 造成的 popstate 次數，這些不是使用者的返回動作 */
let ignore = 0
let onRoot: ((state: unknown) => void) | null = null

/**
 * 瀏覽紀錄的操作排隊執行。history.back() 是非同步的，如果同一瞬間關掉一個子畫面又打開另一個
 * （例如匯入食譜完成後直接進編輯畫面），直接呼叫會讓「退一格」退到剛加的那一格。
 * 所以：先收集同一輪的操作，「退一格＋加一格」互相抵銷（沿用原本那一格），剩下的依序做，退完才做下一個。
 */
const queue: ('push' | 'back')[] = []
let scheduled = false
let waiting = false

function enqueue(op: 'push' | 'back') {
  if (op === 'push' && queue[queue.length - 1] === 'back') queue.pop()
  else queue.push(op)
  if (!scheduled) {
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      run()
    })
  }
}

function run() {
  while (!waiting && queue.length) {
    const op = queue.shift()!
    if (op === 'push') {
      history.pushState({ ...(history.state ?? {}), layer: true }, '')
    } else {
      waiting = true
      ignore += 1
      history.back()
    }
  }
}

window.addEventListener('popstate', (e) => {
  if (ignore > 0) {
    ignore -= 1
    waiting = false
    run()
    return
  }
  const top = stack.pop()
  if (top) top.close()
  else onRoot?.(e.state)
})

/** 沒有子畫面打開時的返回動作（切回上一個分頁） */
export function setRootHandler(fn: ((state: unknown) => void) | null) {
  onRoot = fn
}

export const hasLayers = () => stack.length > 0

/** 切換分頁時整批放掉還開著的子畫面：它們會隨頁面卸除，不需要再各自退一步 */
export function detachLayers() {
  stack.length = 0
  queue.length = 0
}

/**
 * 子畫面打開時佔一格瀏覽紀錄；使用者做返回動作時呼叫 close。
 * 由畫面上的按鈕關閉時，會自己把那一格退掉，紀錄不會越積越多。
 */
export function useBackClose(open: boolean, close: () => void) {
  const ref = useRef(close)
  ref.current = close
  useEffect(() => {
    if (!open) return
    const layer: Layer = { close: () => ref.current() }
    stack.push(layer)
    enqueue('push')
    return () => {
      const i = stack.indexOf(layer)
      // 不在清單裡：已經由返回動作關閉，或切換分頁時整批放掉了
      if (i < 0) return
      stack.splice(i, 1)
      enqueue('back')
    }
  }, [open])
}
