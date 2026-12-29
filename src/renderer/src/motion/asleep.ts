/*
 * Spends less on what moves by itself while it is watched less. Out of sight (minimised, in the tray, or covered all
 * over, which Chromium reports as hidden too) it holds: <html> carries `data-asleep`, styles/ambient.css pauses its
 * loops where they are and the script-drawn ones ask for no frames. In view but without the focus for a while, it goes
 * on at a lower frame rate: <html> carries `data-drowsy`. What says that work is under way (spinners, the progress
 * line, the water of a push) has no part in either.
 */

/** How long (ms) a window without the focus still moves at the full rate. */
const BLURRED_MS = 10_000
/** ms between two frames after that: about 15 a second. */
export const DROWSY_GAP = 66
/** Sent to the window when it is in view again. */
export const WAKE = 'nova:wake'

const marked = (name: string) => typeof document !== 'undefined' && document.documentElement.hasAttribute(name)
export const asleep = () => marked('data-asleep')
export const drowsy = () => marked('data-drowsy')

/**
 * Takes the CSS loops of styles/ambient.css down to the low rate. A stylesheet cannot give them one, so each is held at
 * a playback rate of 0 and set forward by hand. Returns how to let them run again.
 */
function stepLoops() {
  const rates = new WeakMap<Animation, number>()
  const loops = () => document.getAnimations().filter((a) => (a as CSSAnimation).animationName?.startsWith('amb-'))
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    for (const a of loops()) {
      // Not one the stylesheet pauses, nor one still in its delay: at rate 0 that one would never start.
      if (a.playState !== 'running' || a.effect?.getComputedTiming().progress == null) continue
      // It runs at a rate: new here, or pointed at since (motion/hasten.ts).
      if (a.playbackRate) {
        rates.set(a, a.playbackRate)
        a.playbackRate = 0
      } else a.currentTime = Number(a.currentTime) + (now - last) * (rates.get(a) ?? 1)
    }
    last = now
  }, DROWSY_GAP)
  return () => {
    clearInterval(timer)
    for (const a of loops()) {
      const rate = rates.get(a)
      if (rate !== undefined) a.playbackRate = rate
    }
  }
}

/** Watches for the above; returns how to stop, which wakes everything. */
export function sleepWhenUnwatched() {
  const root = document.documentElement
  let timer: ReturnType<typeof setTimeout> | undefined
  let resume: (() => void) | undefined
  const full = () => {
    clearTimeout(timer)
    resume?.()
    resume = undefined
    root.removeAttribute('data-drowsy')
  }
  const blurred = () => {
    full()
    timer = setTimeout(() => {
      root.setAttribute('data-drowsy', '')
      resume = stepLoops()
    }, BLURRED_MS)
  }
  const rouse = () => {
    if (!root.hasAttribute('data-asleep')) return
    root.removeAttribute('data-asleep')
    dispatchEvent(new Event(WAKE))
  }
  const shown = () => {
    if (document.hidden) {
      full()
      root.setAttribute('data-asleep', '')
      return
    }
    rouse()
    // It can come into view behind what has the focus.
    if (!document.hasFocus()) blurred()
  }
  document.addEventListener('visibilitychange', shown)
  addEventListener('focus', full)
  addEventListener('blur', blurred)
  shown()
  return () => {
    document.removeEventListener('visibilitychange', shown)
    removeEventListener('focus', full)
    removeEventListener('blur', blurred)
    full()
    rouse()
  }
}
