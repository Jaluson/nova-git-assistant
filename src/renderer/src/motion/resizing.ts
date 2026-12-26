/** How long after its last change of size the window counts as still again. */
const SETTLED_MS = 200

/**
 * Marks <html> with `data-resizing` while the window changes size. Every frame is then painted anew, and what the page
 * has not painted yet shows as a bare strip along the edge: styles set costly decorations aside until it rests.
 * Returns how to stop watching.
 */
export function watchResizing() {
  const root = document.documentElement
  let settle = 0
  const settled = () => root.removeAttribute('data-resizing')
  const resized = () => {
    root.setAttribute('data-resizing', '')
    clearTimeout(settle)
    settle = window.setTimeout(settled, SETTLED_MS)
  }
  addEventListener('resize', resized)
  return () => {
    removeEventListener('resize', resized)
    clearTimeout(settle)
    settled()
  }
}
