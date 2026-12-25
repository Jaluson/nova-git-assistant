/* What the pointer or the keyboard is on runs faster: its ambient loops (styles/ambient.css) pick up speed and ease
   back, never at once. The history graph, drawn by script, takes the same curve. */

const FAST = 3
/** ms to reach full speed, and to come back from it. */
const UP = 900
const DOWN = 600

/** The playback rate `at` (0 to 1) of the way to full speed, slow to start and to arrive. */
export const quickened = (at: number) => 1 + (FAST - 1) * at * at * (3 - 2 * at)

/** Moves `at` toward full speed (`on`) or back by `passed` ms. */
export const ramp = (at: number, on: boolean, passed: number) => (on ? Math.min(1, at + passed / UP) : Math.max(0, at - passed / DOWN))

/** What an ambient loop belongs to: the control, row or drawing that is pointed at. */
const HOSTS = 'button, li, .tree, .ws-commit, .upstream, .art'

export function hastenAmbient() {
  const runs = new Map<Element, number>()
  let pointed: Element | null = null
  let focused: Element | null = null
  let frame = 0
  let last = 0
  // The two halves of a split button are one thing: the light under them is neither one's.
  const hostOf = (target: EventTarget | null) => (target instanceof Element ? (target.closest('.ws-split') ?? target.closest(HOSTS)) : null)

  const step = (now: number) => {
    const passed = Math.min(50, now - last)
    last = now
    let moving = false
    for (const [host, was] of runs) {
      const on = host === pointed || host === focused
      const at = ramp(was, on, passed)
      for (const loop of host.getAnimations?.({ subtree: true }) ?? [])
        if ((loop as CSSAnimation).animationName?.startsWith('amb-')) loop.updatePlaybackRate(quickened(at))
      if (!on && !at) runs.delete(host)
      else runs.set(host, at)
      if (at !== (on ? 1 : 0)) moving = true
    }
    frame = moving ? requestAnimationFrame(step) : 0
  }
  const wake = () => {
    for (const host of [pointed, focused]) if (host && !runs.has(host)) runs.set(host, 0)
    if (frame || !runs.size) return
    last = performance.now()
    frame = requestAnimationFrame(step)
  }
  const over = (e: Event) => {
    pointed = hostOf(e.target)
    wake()
  }
  const out = (e: PointerEvent) => {
    // Gone from the window: nothing is pointed at.
    if (e.relatedTarget) return
    pointed = null
    wake()
  }
  const focus = (e: Event) => {
    focused = e.target instanceof Element && e.target.matches(':focus-visible') ? hostOf(e.target) : null
    wake()
  }
  const blur = () => {
    focused = null
    wake()
  }
  document.addEventListener('pointerover', over)
  document.addEventListener('pointerout', out)
  document.addEventListener('focusin', focus)
  document.addEventListener('focusout', blur)
  return () => {
    cancelAnimationFrame(frame)
    document.removeEventListener('pointerover', over)
    document.removeEventListener('pointerout', out)
    document.removeEventListener('focusin', focus)
    document.removeEventListener('focusout', blur)
  }
}
