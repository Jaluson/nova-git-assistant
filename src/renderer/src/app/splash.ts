// The start screen of index.html. It stays over the window until the app has something of its own to show, so that
// one picture leads from the launch to the first page, with no spinner card in between.
import { playOut } from '@/motion/ghost'
import { MOTION } from '@/motion/timing'

let splash: HTMLElement | null = null

/** Lifts the start screen out of the root before React takes that over. */
export function holdSplash() {
  splash = document.querySelector<HTMLElement>('#root > .splash')
  if (!splash) return
  document.body.append(splash)
  // Whatever becomes of the app, the start screen does not stay over it.
  setTimeout(dismissSplash, 8000)
}

/** Fades it out once what lies beneath has been drawn. Safe to call again. */
export function dismissSplash() {
  const el = splash
  if (!el) return
  splash = null
  requestAnimationFrame(() => requestAnimationFrame(() => playOut(el, [{ opacity: 1 }, { opacity: 0 }], MOTION.fast)))
  // A window out of sight draws no frames.
  setTimeout(() => el.remove(), 1000)
}
