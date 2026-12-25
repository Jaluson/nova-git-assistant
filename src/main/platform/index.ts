import { dialog, shell, type BrowserWindow } from 'electron'
import { realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
import { DECLINED } from '../../shared/ask'
import { mt } from '../lang'
export function samePath(a: string, b: string) {
  return relative(a, b) === ''
}
/** Whether `child` is `parent` or somewhere inside it. */
export function within(parent: string, child: string) {
  const r = relative(parent, child)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}
/** Lets the user pick a folder, the Git program or any other program; undefined when cancelled. */
export async function choose(win: BrowserWindow, title: string, what: 'folder' | 'git' | 'program' = 'folder') {
  const result = await dialog.showOpenDialog(win, {
    title,
    properties: what === 'folder' ? ['openDirectory', 'createDirectory'] : ['openFile'],
    ...(what === 'program' && process.platform === 'win32' && { filters: [{ name: 'exe', extensions: ['exe'] }] }),
  })
  if (result.canceled) return
  const path = await realpath(result.filePaths[0])
  if (what === 'git' && basename(path).toLowerCase() !== (process.platform === 'win32' ? 'git.exe' : 'git'))
    throw Error('请选择 Git 可执行文件')
  return path
}
export async function reveal(path: string) {
  const error = await shell.openPath(path)
  if (error) throw Error(error)
}
export function revealItem(path: string) {
  shell.showItemInFolder(path)
}
type AskOptions = { message: string; detail?: string; ok?: string; cancel?: string; danger?: boolean; other?: string; remember?: string }
/** `other`: went ahead the second way; `remember`: the box to keep the answer was ticked. */
export type Answer = { ok: boolean; other?: boolean; remember?: boolean }
const no: Answer = { ok: false }
/** A question with its defaults filled in. */
type Asked = { message: string; detail: string; ok: string; cancel: string; danger: boolean; other?: string; remember?: string }
/** A question of a window, from asked until answered. `timer` moves it to the system dialog if the page stops confirming it. */
type Pending = { id: number; q: Asked; done: (answer: Answer) => void; timer?: ReturnType<typeof setTimeout> }
/** The questions of one window: at most one is on its page at a time; the rest wait here, in order. */
type Lane = { open?: Pending; waiting: Pending[] }
const lanes = new WeakMap<BrowserWindow, Lane>()
/** How long the page may go without confirming its open question before the question moves to the system dialog. */
const SHOW_LIMIT = 5000
let asked = 0
function laneOf(win: BrowserWindow): Lane {
  let lane = lanes.get(win)
  if (!lane) lanes.set(win, (lane = { waiting: [] }))
  return lane
}
/**
 * Asks the user in the app's own dialog, one question at a time per window. The page confirms its open
 * question while it stays on screen. A question left unconfirmed for too long, or asked while the page is
 * loading, moves to the system dialog instead, so it never waits on a page that cannot show it.
 * Resolves true only when the confirm button is pressed.
 */
export function ask(win: BrowserWindow, o: Omit<AskOptions, 'other' | 'remember'>): Promise<boolean> {
  return askMore(win, o).then((a) => a.ok)
}
/** Like `ask`, for a question with a second way to go ahead or an answer to keep. */
export function askMore(win: BrowserWindow, o: AskOptions): Promise<Answer> {
  const web = win.webContents
  if (win.isDestroyed() || web.isDestroyed() || web.isCrashed()) return Promise.resolve(no)
  const q: Asked = {
    message: o.message,
    detail: o.detail ?? '',
    ok: o.ok ?? '确认',
    cancel: o.cancel ?? '取消',
    danger: o.danger ?? false,
    other: o.other,
    remember: o.remember,
  }
  return new Promise((done) => {
    laneOf(win).waiting.push({ id: ++asked, q, done })
    next(win)
  })
}
/** Puts the next waiting question of `win` on its page, unless a question is already open there. */
function next(win: BrowserWindow) {
  const lane = laneOf(win)
  const pending = lane.open ? undefined : lane.waiting.shift()
  if (!pending) return
  lane.open = pending
  const web = win.webContents
  if (web.isLoading() || web.isDestroyed() || web.isCrashed()) {
    move(win, pending)
    return
  }
  if (!win.isFocused()) win.flashFrame(true)
  arm(win, pending)
  web.send('ask', { id: pending.id, ...pending.q })
}
/** (Re)starts the limit for an open question: the page has to confirm it again before it runs out. */
function arm(win: BrowserWindow, pending: Pending) {
  clearTimeout(pending.timer)
  pending.timer = setTimeout(() => move(win, pending), SHOW_LIMIT)
}
/** Takes `pending` off its page. False when it is no longer the open question of `win`. */
function release(win: BrowserWindow, pending: Pending) {
  const lane = laneOf(win)
  if (lane.open !== pending) return false
  lane.open = undefined
  clearTimeout(pending.timer)
  return true
}
/** Settles the question with the answer from the page, then puts the next one up. */
function close(win: BrowserWindow, pending: Pending, answer: Answer) {
  if (!release(win, pending)) return
  pending.done(answer)
  next(win)
}
/** Asks the question in the system dialog instead, then puts the next one up. */
function move(win: BrowserWindow, pending: Pending) {
  if (!release(win, pending)) return
  // A question the system dialog cannot show counts as cancelled, so the caller is not left waiting.
  void system(win, pending.q).then(pending.done, () => pending.done(no))
  next(win)
}
/**
 * Asked while the page hangs, so in the system's own box. Waiting is the default; `signal` puts the box away once the
 * page answers again. Resolves true to load the page again.
 */
export async function askReload(win: BrowserWindow, signal: AbortSignal): Promise<boolean> {
  const q: Asked = {
    message: '界面暂时没有响应',
    detail: '可以继续等待，或重新加载界面。重新加载会丢失还没保存的输入，正在进行的 Git 操作不受影响。',
    ok: '重新加载界面',
    cancel: '继续等待',
    danger: false,
  }
  return (await system(win, q, signal)).ok
}
/** The system's own question box, for when the app's dialog cannot be used. */
async function system(win: BrowserWindow, q: Asked, signal?: AbortSignal): Promise<Answer> {
  if (win.isDestroyed()) return no
  const { response, checkboxChecked } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [q.cancel, q.ok, ...(q.other ? [q.other] : [])].map((label) => mt(label)),
    ...(q.remember && { checkboxLabel: mt(q.remember) }),
    defaultId: 0,
    cancelId: 0,
    message: mt(q.message),
    detail: mt(q.detail),
    signal,
  })
  return { ok: response > 0, other: response === 2, remember: checkboxChecked }
}
/**
 * The page of `win` answers question `id` (`ok` given), or confirms it is still on screen (`ok` omitted).
 * Returns false when `id` is not the question open on that page, so the page drops it.
 */
export function reply(win: BrowserWindow, id: number, ok?: boolean, more: Omit<Answer, 'ok'> = {}): boolean {
  const pending = laneOf(win).open
  if (!pending || pending.id !== id) return false
  if (ok === undefined) arm(win, pending)
  else close(win, pending, { ok, ...more })
  return true
}
/** The page of `win` is going away (it reloads, or the window closes): its questions are cancelled. */
export function pageGone(win: BrowserWindow) {
  const lane = laneOf(win)
  const all = [lane.open, ...lane.waiting].filter((p): p is Pending => p !== undefined)
  lane.open = undefined
  lane.waiting = []
  for (const pending of all) {
    clearTimeout(pending.timer)
    pending.done(no)
  }
}
export async function confirm(win: BrowserWindow, message: string, detail: string, danger = false) {
  if (!(await ask(win, { message, detail, danger }))) throw Error(DECLINED)
}
