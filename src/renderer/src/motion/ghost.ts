import { EASE_IN } from './timing'

/*
 * A copy of an element that has left the page, to play its way out: it is seen, but not read, pressed, found or chosen.
 */

/** What would let a copy be taken for the element itself. */
const MARKS = ['data-flip', 'data-tip', 'data-tip-keys', 'data-tip-detail', 'data-testid', 'data-nav', 'data-current', 'data-open', 'data-hash', 'data-autofocus', 'data-mark', 'data-name-of', 'id', 'role', 'aria-current', 'aria-selected', 'aria-pressed']

export function ghostOf(el: HTMLElement): HTMLElement {
  const ghost = el.cloneNode(true) as HTMLElement
  for (const node of [ghost, ...ghost.querySelectorAll('*')]) {
    for (const name of MARKS) node.removeAttribute(name)
    // The ground under the chosen row of the sidebar must not go to a copy either.
    node.classList.remove('chosen')
  }
  ghost.dataset.ghost = ''
  ghost.inert = true
  ghost.setAttribute('aria-hidden', 'true')
  return ghost
}

/** Where `el` is in the window and how its corners are cut, to lay something over it. */
export function boxOf(el: Element) {
  const r = el.getBoundingClientRect()
  return {
    left: r.left + 'px',
    top: r.top + 'px',
    width: r.width + 'px',
    height: r.height + 'px',
    borderRadius: getComputedStyle(el).borderRadius,
  }
}

/** Where something drawn over `el` goes so that it is not hidden: the dialog or popover `el` is in, else the page. */
export const topLayerOf = (el: Element) => el.closest('dialog[open], [popover]:popover-open') ?? document.body

/** Plays `frames` on a ghost that is on the page, then takes it off. */
export function playOut(ghost: HTMLElement, frames: Keyframe[], ms: number) {
  // Without a frame (the window hidden) the animation never ends.
  const late = setTimeout(() => ghost.remove(), ms * 2)
  ghost.animate(frames, { duration: ms, easing: EASE_IN, fill: 'forwards' }).onfinish = () => {
    clearTimeout(late)
    ghost.remove()
  }
}
