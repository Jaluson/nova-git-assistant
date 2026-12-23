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
// An unfocused window dims its toolbar, like native Windows apps.
const blur = () => (document.documentElement.dataset.blur = '')
const focus = () => delete document.documentElement.dataset.blur
window.addEventListener('blur', blur)
window.addEventListener('focus', focus)
