import { addLog, errorText } from '@/git/session'
import { api } from './bridge'

// This is a program window, not a web page: what a browser does on its own is turned off here.
const textFields = 'input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=hidden]), textarea'
// Only what the app made draggable drags, and the text of a field: not pictures, icons or a swept-over selection.
window.addEventListener('dragstart', (e) => {
  const from = e.target instanceof Element ? e.target : (e.target as Node).parentElement
  if (!from?.closest('[draggable=true], input, textarea, [contenteditable=true]')) e.preventDefault()
})
// No autoscroll on the middle button, which still closes a tab (that is its auxclick).
window.addEventListener('mousedown', (e) => {
  if (e.button === 1) e.preventDefault()
})
// No bubble of the browser over a field it finds wrong: the forms say it themselves.
window.addEventListener('invalid', (e) => e.preventDefault(), true)
// Tab does not walk the buttons and rows of the window. It only goes from one text field of a form, a dialog or the code
// editor's search panel to the next.
window.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return
    // In a code editor Tab indents; the editor sees to it.
    if ((e.target as Element).closest?.('.cm-content')) return
    e.preventDefault()
    const from = e.target as HTMLInputElement
    const box = from.matches(textFields) && from.closest('form, dialog, .cm-search')
    if (!box) return
    const fields = Array.from(box.querySelectorAll<HTMLInputElement>(textFields)).filter(
      (f) => !f.disabled && f.tabIndex >= 0 && !f.closest('[inert]') && f.checkVisibility({ visibilityProperty: true }),
    )
    fields[(fields.indexOf(from) + (e.shiftKey ? fields.length - 1 : 1)) % fields.length]?.focus()
  },
  true,
)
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
// The buttons at the foot of a dialog: left and right step between them, as in any system dialog, since Tab does not.
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
  const from = e.target as HTMLElement
  const foot = from.matches('button') && from.closest('dialog footer')
  if (!foot) return
  const buttons = Array.from(foot.querySelectorAll<HTMLButtonElement>('button:enabled'))
  e.preventDefault()
  buttons[Math.max(0, Math.min(buttons.length - 1, buttons.indexOf(from as HTMLButtonElement) + (e.key === 'ArrowRight' ? 1 : -1)))]?.focus()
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
  // Up and down go from row to row, past the small tools at the end of one: those are for the pointer and the menu.
  const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('button:enabled')).filter(
    (b) => b.offsetWidth && !b.closest('.ws-acts, .group-extra') && !b.matches('.tree > button + button'),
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
