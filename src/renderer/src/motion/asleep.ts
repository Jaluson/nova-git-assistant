/*
 * Holds what moves by itself while nobody is looking: at once when the window is out of sight, a little after it loses
 * the focus, and after a while without any input. <html> then carries `data-asleep`: styles/ambient.css pauses its
 * loops where they are, and motion/ambient.ts stops asking for frames. What says that work is under way (spinners, the
 * progress line) has no part in it.
 */

/** How long (ms) a window without the focus is still taken to be watched, and one nobody has touched. */
const BLURRED_MS = 10_000
const IDLE_MS = 60_000
/** Sent to the window when someone is back. */
export const WAKE = 'nova:wake'

export const asleep = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-asleep')

/** Watches for the above; returns how to stop, which wakes everything. */
export function sleepWhenUnwatched() {
  const root = document.documentElement
  let timer: ReturnType<typeof setTimeout> | undefined
  /** When to fall asleep. Input only moves this on, so a moving pointer sets no timers. */
  let due = 0
  const sleep = () => root.setAttribute('data-asleep', '')
  const rouse = () => {
    if (!root.hasAttribute('data-asleep')) return
    root.removeAttribute('data-asleep')
    dispatchEvent(new Event(WAKE))
  }
  const check = () => {
    const left = due - performance.now()
    if (left > 0) return void (timer = setTimeout(check, left))
    timer = undefined
    sleep()
  }
  const arm = (ms: number) => {
    clearTimeout(timer)
    due = performance.now() + ms
    timer = setTimeout(check, ms)
  }
  const touched = () => {
    if (document.hidden) return
    rouse()
    due = performance.now() + IDLE_MS
    timer ??= setTimeout(check, IDLE_MS)
  }
  const focused = () => {
    rouse()
    arm(IDLE_MS)
  }
  const blurred = () => arm(BLURRED_MS)
  const shown = () => {
    if (!document.hidden) return focused()
    clearTimeout(timer)
    timer = undefined
    sleep()
  }
  const inputs = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const
  for (const name of inputs) document.addEventListener(name, touched, { capture: true, passive: true })
  document.addEventListener('visibilitychange', shown)
  addEventListener('focus', focused)
  addEventListener('blur', blurred)
  arm(IDLE_MS)
  return () => {
    clearTimeout(timer)
    for (const name of inputs) document.removeEventListener(name, touched, { capture: true })
    document.removeEventListener('visibilitychange', shown)
    removeEventListener('focus', focused)
    removeEventListener('blur', blurred)
    rouse()
  }
}
