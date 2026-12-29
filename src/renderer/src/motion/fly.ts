import { SPRING_EASE } from './spring'
import { MOTION, reducedMotion } from './timing'

/*
 * A shared element between two places: the name of what was chosen travels from where it was pressed to where it now
 * stands, so the eye keeps hold of it while the page changes.
 */

/** How long the place it goes to may take to show: opening a repository reads it first. */
const WAIT_MS = 1500

let cancel: (() => void) | undefined

/**
 * Carries the name of what was chosen (`data-name-of="id"`) from the list it was chosen in (`within`) to its row in the
 * sidebar once it is the open repository.
 */
export function flyTo(id: string, within: string) {
  const named = `[data-name-of="${CSS.escape(id)}"]`
  const source = document.querySelector(`${within} ${named}`)
  const find = () => document.querySelector<HTMLElement>(`.sidebar .tree.chosen ${named}`)
  cancel?.()
  if (!source || reducedMotion() || typeof source.animate !== 'function') return
  const from = source.getBoundingClientRect()
  const words = source.textContent
  if (!from.width || !words) return
  const until = performance.now() + WAIT_MS
  let frame = 0
  let end = () => {}
  const look = () => {
    const target = find()
    const to = target?.getBoundingClientRect()
    if (!target || !to?.width) {
      if (performance.now() < until) frame = requestAnimationFrame(look)
      return
    }
    const ghost = document.createElement('span')
    ghost.className = 'fx-fly'
    ghost.setAttribute('aria-hidden', 'true')
    ghost.textContent = words
    const { font, color } = getComputedStyle(target)
    Object.assign(ghost.style, { left: to.left + 'px', top: to.top + 'px', font, color })
    document.body.append(ghost)
    target.style.opacity = '0'
    // Once: a late timer must not give back a target the next flight has hidden.
    end = () => {
      end = () => {}
      ghost.remove()
      target.style.opacity = ''
    }
    const anim = ghost.animate(
      [{ translate: `${from.left - to.left}px ${from.top - to.top}px`, scale: String(from.height / to.height) }, { translate: '0 0', scale: '1' }],
      { duration: MOTION.spring, easing: SPRING_EASE, fill: 'both' },
    )
    anim.onfinish = () => end()
    setTimeout(() => end(), MOTION.spring * 2)
  }
  frame = requestAnimationFrame(look)
  cancel = () => {
    cancelAnimationFrame(frame)
    end()
  }
}
