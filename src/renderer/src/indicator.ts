import { useCallback, useEffect, useLayoutEffect, type RefObject } from 'react'

/**
 * Keeps one shared indicator over the element that matches `selector` inside `container`, so it
 * glides between rows as the selection moves. The indicator's transform springs (see .tree-indicator
 * in tokens.css); this hook only measures and writes straight to the DOM, so the list never re-renders.
 *
 * `container` must be positioned (position: relative) and must scroll, because the indicator uses
 * content coordinates. It is placed after every render, when the container resizes, and when any
 * <details> inside it opens or closes. A missing or zero-height match hides the indicator.
 */
export function useSharedIndicator(
  container: RefObject<HTMLElement | null>,
  indicator: RefObject<HTMLElement | null>,
  selector: string,
) {
  const place = useCallback(() => {
    const box = container.current
    const mark = indicator.current
    if (!box || !mark) return
    const target = box.querySelector<HTMLElement>(selector)
    const r = target?.getBoundingClientRect()
    if (!target || !r || r.height === 0) {
      mark.removeAttribute('data-visible')
      return
    }
    const b = box.getBoundingClientRect()
    mark.style.width = `${r.width}px`
    mark.style.height = `${r.height}px`
    mark.style.transform = `translate3d(${r.left - b.left}px, ${r.top - b.top + box.scrollTop}px, 0)`
    mark.setAttribute('data-visible', '')
    // The first placement lands without a transition; the spring only runs for later moves.
    if (!mark.hasAttribute('data-ready')) requestAnimationFrame(() => mark.setAttribute('data-ready', ''))
  }, [container, indicator, selector])

  // Every render: the selection may have moved. Only writes styles, so it is cheap.
  useLayoutEffect(() => place())

  useEffect(() => {
    const box = container.current
    if (!box) return
    const observer = new ResizeObserver(place)
    observer.observe(box)
    // <details> toggles do not bubble, so listen in the capture phase.
    box.addEventListener('toggle', place, true)
    return () => {
      observer.disconnect()
      box.removeEventListener('toggle', place, true)
    }
  }, [container, place])
}
