import { type RefObject, useLayoutEffect, useRef } from 'react'
import { HOLD_MS } from './held'
import { duration, EASE, MOTION } from './timing'

/**
 * Lets the content of `box` rise and fade in when `key` changes, so that one content does not cut to the next. It starts half
 * there, as an empty box in between would flash, and stepping through a list quickly shows every content at once.
 * Nothing plays when `within` changes too: what is around the box is then new as well, and comes in by itself.
 */
export function useSettle(box: RefObject<HTMLElement | null>, key: string, within = '') {
  const last = useRef({ key, within, at: -Infinity })
  useLayoutEffect(() => {
    const before = last.current
    if (before.key === key && before.within === within) return
    const now = performance.now()
    last.current = { key, within, at: now }
    const ms = duration(MOTION.fast)
    if (!ms || before.within !== within || now - before.at < HOLD_MS) return
    // Coming up the last few pixels, so the change reads as one thing replacing another.
    box.current?.animate([{ opacity: 0.5, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: ms, easing: EASE })
  }, [box, key, within])
}
