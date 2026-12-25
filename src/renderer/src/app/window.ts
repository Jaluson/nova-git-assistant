import { addLog, errorText } from '@/git/session'
import { api } from './bridge'

window.addEventListener('dragstart', (e) => {
  if ((e.target as Element).closest('img,a,svg')) e.preventDefault()
})
window.addEventListener(
  'wheel',
  (e) => {
    if (!(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    if (e.deltaY) dispatchEvent(new CustomEvent('nova:zoom', { detail: e.deltaY < 0 ? 1 : -1 }))
  },
  { passive: false },
)
// Dropping a folder from Explorer: show a hint while dragging, then hand the path to the app.
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
window.addEventListener('dragenter', (e) => {
  if (hasFiles(e)) document.body.dataset.dropping = ''
})
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault()
})
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) delete document.body.dataset.dropping
})
window.addEventListener('drop', (e) => {
  delete document.body.dataset.dropping
  const file = e.dataTransfer?.files[0]
  if (!file) return
  e.preventDefault()
  const path = api.pathFor(file)
  if (path) dispatchEvent(new CustomEvent('nova:drop', { detail: path }))
})
// Uncaught errors go to the local log file only; the first one is also shown in the session log.
window.addEventListener('error', (e) => {
  api.logError(`${e.message} (${e.filename}:${e.lineno})`)
  addLog(e.message, 'error')
})
window.addEventListener('unhandledrejection', (e) => {
  api.logError('unhandled rejection: ' + errorText(e.reason))
  addLog(errorText(e.reason), 'error')
})
window.addEventListener('contextmenu', (e) => {
  if (!(e.target as Element).closest('input,textarea,.selectable,[contenteditable=true]')) e.preventDefault()
})
// Ctrl+A: native in text fields; inside a focused selectable block (diff, log) it selects only
// that block; anywhere else it does nothing instead of highlighting the whole window.
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== 'KeyA') return
  const target = e.target as HTMLElement
  if (target.closest('input:not([type=checkbox],[type=radio]),textarea,[contenteditable=true]')) return
  e.preventDefault()
  const block = target.closest('.selectable')
  if (!block) return window.getSelection()?.removeAllRanges()
  const range = document.createRange()
  range.selectNodeContents(block)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
})
// Trees (`data-tree`): the right arrow opens a branch, then steps into it; the left one closes it, then steps out. A branch
// is a <details> or a `data-node`; its head is the <summary> or `data-head`, its switch the <summary> or `data-fold`.
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
  const rows = 'summary, .tree > button:first-child, .ws-main'
  const at = (e.target as Element).closest<HTMLElement>(rows + ', [data-fold]')
  if (!at?.closest('[data-tree]')) return
  const branch = (el: Element | null | undefined) => el?.closest('details, [data-node]')
  const part = (node: Element, name: 'head' | 'fold') =>
    node.querySelector<HTMLElement>(node.matches('details') ? ':scope > summary' : `[data-${name}]`)
  let node = branch(at)
  if (!node) return
  e.preventDefault()
  const head = part(node, 'head'),
    fold = part(node, 'fold')
  const onHead = at === head || at === fold
  const open = node.matches('details') ? (node as HTMLDetailsElement).open : fold?.getAttribute('aria-expanded') === 'true'
  if (e.key === 'ArrowRight') {
    if (!onHead) return
    if (fold && !open) return fold.click()
    const inside = Array.from(node.querySelectorAll<HTMLElement>(rows)).find((row) => row !== head && row.offsetWidth)
    return inside?.focus()
  }
  if (onHead) {
    if (fold && open) return fold.click()
    node = branch(node.parentElement)
  }
  if (node) part(node, 'head')?.focus()
})
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
  const list = (e.target as Element).closest('[data-list]')
  if (!list) return
  const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('button:enabled')).filter(
    (b) => b.offsetWidth,
  )
  const i = buttons.indexOf(e.target as HTMLButtonElement)
  if (i >= 0) {
    e.preventDefault()
    const to = i + (e.key === 'ArrowDown' ? 1 : -1)
    // A windowed list holds only the rows near the screen, so wrapping would jump to the wrong end: stop at the edges.
    if (list.hasAttribute('data-windowed')) buttons[to]?.focus()
    else buttons[(to + buttons.length) % buttons.length].focus()
  }
})
