import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Action, Command, State } from '../src/shared/ipc'
import { tempRepo } from './repo'

// The main process's handlers of `git` and `manage`, called as the page calls them, with a real Git. Only what needs a
// window is stood in for: Electron, the questions to the user and the folder chooser.
type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>
const { handlers, confirm, choose } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  confirm: vi.fn<(win: unknown, message: string, detail: string, danger?: boolean) => Promise<void>>(),
  choose: vi.fn<() => Promise<string | undefined>>(),
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getAppPath: () => '', getVersion: () => '0.0.0' },
  dialog: {},
  shell: {},
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
}))
vi.mock('../src/main/platform', async (original) => ({ ...(await original<object>()), confirm, choose }))
vi.mock('../src/main/platform/launch', () => ({}))
vi.mock('../src/main/notify', () => ({ finished: () => undefined }))
vi.mock('../src/main/shell', () => ({ syncShell: () => undefined, showBadge: () => undefined }))
vi.mock('../src/main/window', () => ({ applyBackdrop: () => undefined, desktopSupported: () => false }))

import { page, setStore, setWindow, store } from '../src/main/context'
import { Git } from '../src/main/git'
import { registerManage } from '../src/main/ipc/manage'
import { registerRun } from '../src/main/ipc/run'
import { Store } from '../src/main/store'

const DECLINE = new Error('declined')
let t: ReturnType<typeof tempRepo>
let event: unknown
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args)
const git = (c: Command) => call('git', 'one', c)
const manage = (a: Action) => call('manage', a) as Promise<State>

beforeEach(async () => {
  t = tempRepo('nova-handlers-')
  t.commit('first', { 'a.txt': 'a\n' })
  const frame = { url: page }
  const webContents = { mainFrame: frame, send: () => undefined }
  event = { sender: webContents, senderFrame: frame }
  setWindow({ webContents, isDestroyed: () => false, setProgressBar: () => undefined } as never)
  setStore(new Store(join(t.base, 'nova.json')))
  await store.update((v) => void v.repos.push({ id: 'one', name: 'repo', path: t.repo, star: false }))
  if (!handlers.size) {
    registerRun()
    registerManage()
  }
  confirm.mockReset().mockResolvedValue(undefined)
  choose.mockReset()
})
afterEach(() => {
  vi.restoreAllMocks()
  t.done()
})

// ---- removing a worktree

/** A worktree without a branch that has `count` commits of its own. */
function detached(count: number) {
  const path = join(t.base, 'side')
  t.cli('worktree', 'add', '-q', '--detach', path)
  for (let i = 1; i <= count; i++) t.cli('-C', path, 'commit', '-q', '--allow-empty', '-m', `only here ${i}`)
  return path
}

test('removing a worktree names the commits only it has, and declining keeps it', async () => {
  const path = detached(2)
  confirm.mockRejectedValue(DECLINE)
  await expect(git({ op: 'worktreeRemove', path })).rejects.toThrow('declined')
  const [, message, detail, danger] = confirm.mock.calls[0]!
  expect(message).toBe('删除工作树和只在其中的提交？')
  expect(detail).toContain('有 2 个提交不在任何分支、标签或远程上')
  expect(detail).toMatch(/^[0-9a-f]+ only here 2\n[0-9a-f]+ only here 1$/m)
  expect(detail).not.toContain('提交都会保留')
  expect(danger).toBe(true)
  expect(existsSync(path)).toBe(true)
})

test('the list of commits is cut at ten, and uncommitted work is told beside it', async () => {
  const path = detached(12)
  writeFileSync(join(path, 'new.txt'), 'x\n')
  await git({ op: 'worktreeRemove', path })
  const [, message, detail] = confirm.mock.calls[0]!
  expect(message).toBe('删除工作树和其中未提交的改动？')
  expect(detail).toContain('有 1 个文件的改动或未跟踪文件还没提交')
  expect(detail).toContain('有 12 个提交不在任何分支、标签或远程上')
  expect(detail.match(/only here/g)).toHaveLength(10)
  expect(detail).toContain('另有 2 个提交未列出')
  expect(existsSync(path)).toBe(false)
})

test('commits that a branch, a tag or another worktree has are not said to be lost', async () => {
  const path = detached(1)
  const kept = async () => {
    confirm.mockReset().mockRejectedValue(DECLINE)
    await expect(git({ op: 'worktreeRemove', path })).rejects.toThrow('declined')
    const [, message, detail, danger] = confirm.mock.calls[0]!
    expect(message).toBe('删除工作树？')
    expect(detail).toContain('分支和提交都会保留')
    expect(danger).toBe(false)
  }
  const tip = t.cli('-C', path, 'rev-parse', 'HEAD')
  t.cli('branch', 'keeps', tip)
  await kept()
  t.cli('branch', '-qD', 'keeps')
  t.cli('tag', 'keeps', tip)
  await kept()
  t.cli('tag', '-d', 'keeps')
  t.cli('worktree', 'add', '-q', '--detach', join(t.base, 'other'), tip)
  await kept()
})

// ---- cloning into a folder that is not empty

/** The folder the user picks: it has something in it, so the clone gets a folder of its own there. */
function projects() {
  const folder = join(t.base, 'projects')
  mkdirSync(folder)
  writeFileSync(join(folder, 'notes.txt'), 'mine\n')
  choose.mockResolvedValue(folder)
  return folder
}

test('a clone that fails leaves no folder behind, and the same one can be tried again', async () => {
  const folder = projects()
  const missing = join(t.base, 'app.git').replace(/\\/g, '/')
  await expect(manage({ op: 'clone', url: missing })).rejects.toThrow()
  expect(readdirSync(folder)).toEqual(['notes.txt'])
  // The repository is there now.
  t.cli('clone', '-q', '--bare', t.repo, missing)
  const state = await manage({ op: 'clone', url: missing })
  expect(readdirSync(folder).sort()).toEqual(['app', 'notes.txt'])
  expect(existsSync(join(folder, 'app', 'a.txt'))).toBe(true)
  expect(state.repos.map((r) => r.name)).toContain('app')
})

test('what a stopped clone had written goes too, but never a folder that was there before', async () => {
  const folder = projects()
  vi.spyOn(Git.prototype, 'clone').mockImplementation(async (_url, path) => {
    mkdirSync(join(path, '.git'))
    writeFileSync(join(path, '.git', 'partial'), 'x')
    throw new Error('操作已取消')
  })
  await expect(manage({ op: 'clone', url: 'https://example.invalid/app.git' })).rejects.toThrow('操作已取消')
  expect(readdirSync(folder)).toEqual(['notes.txt'])
  // A folder of that name is the user's: it is refused, and stays.
  mkdirSync(join(folder, 'app'))
  writeFileSync(join(folder, 'app', 'work.txt'), 'mine\n')
  await expect(manage({ op: 'clone', url: 'https://example.invalid/app.git' })).rejects.toThrow('EEXIST')
  expect(readdirSync(join(folder, 'app'))).toEqual(['work.txt'])
  // So does an empty folder picked for the clone itself.
  const empty = join(t.base, 'empty')
  mkdirSync(empty)
  choose.mockResolvedValue(empty)
  await expect(manage({ op: 'clone', url: 'https://example.invalid/app.git' })).rejects.toThrow('操作已取消')
  expect(existsSync(empty)).toBe(true)
})
