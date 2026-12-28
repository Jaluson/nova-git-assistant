import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { ghostOf, playOut } from '@/motion/ghost'
import { EASE, EASE_GROW, MOTION, reducedMotion } from '@/motion/timing'

/** How far (px) a name travels as it takes the place of another. */
const TRAVEL = 6

/**
 * The branch name the toolbar's button shows. When another branch of the same repository is switched to, the old name
 * leaves upwards as the new one comes in from below, and the button takes its new width along with them. While the
 * button is covered by its menu, whose head shows the old name, the change waits until the menu has drawn back.
 * `branch` is undefined while the repository's status is not known; what is read then is shown at once.
 */
export function useBranchName(button: RefObject<HTMLButtonElement | null>, id: string, branch: string | undefined): string | undefined {
  const [shown, setShown] = useState({ id, branch })
  /** What the change under way starts from. */
  const from = useRef<{ width: number; text: string }>(undefined)
  // Another repository, or a name where none was known: a different thing is shown, not a change of this one.
  const other = shown.id !== id || (shown.branch !== branch && (shown.branch === undefined || branch === undefined))
  if (other) setShown({ id, branch })
  useLayoutEffect(() => {
    if (other || shown.branch === branch) return
    const el = button.current
    const change = () => {
      const name = el?.querySelector<HTMLElement>(':scope > span:not([data-ghost])')
      from.current = el && name ? { width: el.offsetWidth, text: name.textContent } : undefined
      setShown({ id, branch })
    }
    if (!el?.hasAttribute('data-menu-target')) return change()
    const gone = new MutationObserver(() => {
      if (!el.hasAttribute('data-menu-target')) change()
    })
    gone.observe(el, { attributes: true, attributeFilter: ['data-menu-target'] })
    return () => gone.disconnect()
  }, [button, id, branch, shown, other])
  useLayoutEffect(() => {
    const was = from.current
    from.current = undefined
    const el = button.current
    const name = el?.querySelector<HTMLElement>(':scope > span:not([data-ghost])')
    if (!was || !el || !name || typeof el.animate !== 'function') return
    const calm = reducedMotion()
    const old = ghostOf(name)
    old.textContent = was.text
    Object.assign(old.style, { left: name.offsetLeft + 'px', top: name.offsetTop + 'px' })
    const width = el.offsetWidth
    // Before the name: the arrow is known by being last.
    name.before(old)
    playOut(old, [{ opacity: 1 }, { opacity: 0, translate: calm ? 'none' : `0 ${-TRAVEL}px` }], MOTION.fast)
    name.animate([{ opacity: 0, translate: calm ? 'none' : `0 ${TRAVEL}px` }, { opacity: 1, translate: 'none' }], {
      duration: MOTION.open,
      delay: MOTION.press / 2,
      easing: EASE,
      fill: 'backwards',
    })
    if (!calm && width !== was.width)
      el.animate([{ width: was.width + 'px' }, { width: width + 'px' }], { duration: MOTION.open, easing: EASE_GROW })
  }, [button, shown])
  return other ? branch : shown.branch
}
