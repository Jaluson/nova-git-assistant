import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { confirm, ask, pageGone, reply } from '../src/main/platform'
import { DECLINED } from '../src/shared/ask'

const { showMessageBox } = vi.hoisted(() => ({ showMessageBox: vi.fn() }))
vi.mock('electron', () => ({ dialog: { showMessageBox }, shell: {} }))

type Sent = { channel: string; payload: { id: number; message: string } }

/** A window whose page records what it is sent; `loading` makes the page report that it is still loading. */
function windowOf(loading = false) {
  const sent: Sent[] = []
  let destroyed = false
  const win = {
    isDestroyed: () => destroyed,
    isFocused: () => true,
    flashFrame: () => undefined,
    webContents: {
      isDestroyed: () => false,
      isCrashed: () => false,
      isLoading: () => loading,
      send: (channel: string, payload: Sent['payload']) => sent.push({ channel, payload }),
    },
  } as unknown as BrowserWindow
  return {
    win,
    sent,
    destroy: () => {
      destroyed = true
    },
  }
}
/** The questions the page has been sent, oldest first. */
const onPage = (sent: Sent[]) => sent.filter((s) => s.channel === 'ask').map((s) => s.payload)

beforeEach(() => {
  vi.useFakeTimers()
  showMessageBox.mockReset()
  showMessageBox.mockResolvedValue({ response: 0 })
})
afterEach(() => vi.useRealTimers())

test('the page answers the question on screen', async () => {
  const { win, sent } = windowOf()
  const answer = ask(win, { message: 'a' })
  expect(reply(win, onPage(sent)[0].id, true)).toBe(true)
  await expect(answer).resolves.toBe(true)
  expect(showMessageBox).not.toHaveBeenCalled()
})

test('a confirmation answered with Cancel fails in the way the page keeps quiet about', async () => {
  const { win, sent } = windowOf()
  const a = confirm(win, 'a', '')
  reply(win, onPage(sent)[0].id, false)
  await expect(a).rejects.toThrow(DECLINED)
})

test('questions of one window go to the page one at a time, in order', async () => {
  const { win, sent } = windowOf()
  const a = ask(win, { message: 'a' })
  const b = ask(win, { message: 'b' })
  expect(onPage(sent).map((p) => p.message)).toEqual(['a'])
  reply(win, onPage(sent)[0].id, false)
  await expect(a).resolves.toBe(false)
  expect(onPage(sent).map((p) => p.message)).toEqual(['a', 'b'])
  reply(win, onPage(sent)[1].id, true)
  await expect(b).resolves.toBe(true)
})

test('a reply for a question that is not open is refused', async () => {
  const { win, sent } = windowOf()
  const a = ask(win, { message: 'a' })
  ask(win, { message: 'b' })
  const first = onPage(sent)[0].id
  expect(reply(win, first + 1, true)).toBe(false) // queued, not on the page
  expect(reply(win, 999999, true)).toBe(false)
  expect(reply(win, first, true)).toBe(true)
  await expect(a).resolves.toBe(true)
  expect(reply(win, first, true)).toBe(false) // already settled
})

test('confirming the question on screen keeps it open', async () => {
  const { win, sent } = windowOf()
  const a = ask(win, { message: 'a' })
  const id = onPage(sent)[0].id
  await vi.advanceTimersByTimeAsync(4000)
  expect(reply(win, id)).toBe(true)
  await vi.advanceTimersByTimeAsync(4000)
  expect(showMessageBox).not.toHaveBeenCalled()
  reply(win, id, false)
  await expect(a).resolves.toBe(false)
})

test('a question the page stops confirming moves to the system dialog, and the next goes to the page', async () => {
  showMessageBox.mockResolvedValue({ response: 1 })
  const { win, sent } = windowOf()
  const a = ask(win, { message: 'a' })
  const b = ask(win, { message: 'b' })
  await vi.advanceTimersByTimeAsync(5000)
  await expect(a).resolves.toBe(true)
  expect(showMessageBox).toHaveBeenCalledTimes(1)
  expect(onPage(sent).map((p) => p.message)).toEqual(['a', 'b'])
  reply(win, onPage(sent)[1].id, true)
  await expect(b).resolves.toBe(true)
})

test('a question asked while the page is loading goes straight to the system dialog', async () => {
  const { win, sent } = windowOf(true)
  await expect(ask(win, { message: 'a' })).resolves.toBe(false)
  expect(sent).toHaveLength(0)
  expect(showMessageBox).toHaveBeenCalledTimes(1)
})

test('a system dialog that cannot be shown counts as cancelled', async () => {
  showMessageBox.mockRejectedValue(Error('no dialog'))
  const { win } = windowOf(true)
  await expect(ask(win, { message: 'a' })).resolves.toBe(false)
})

test('a page that goes away cancels its open and waiting questions', async () => {
  const { win } = windowOf()
  const a = ask(win, { message: 'a' })
  const b = ask(win, { message: 'b' })
  pageGone(win)
  await expect(a).resolves.toBe(false)
  await expect(b).resolves.toBe(false)
})

test('a destroyed window is not asked', async () => {
  const { win, destroy } = windowOf()
  destroy()
  await expect(ask(win, { message: 'a' })).resolves.toBe(false)
})
