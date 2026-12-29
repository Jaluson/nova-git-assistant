import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AiReply, AiRequest } from '../src/shared/ai'
import { tempRepo } from './repo'

// The main process's `ai` handler, called as the page calls it, with a real Git. Electron, the questions to the user
// and the provider itself are stood in for.
type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>
const { handlers, confirm, fetch, userData } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  confirm: vi.fn<(win: unknown, message: string, detail: string) => Promise<void>>(),
  fetch: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
  userData: { path: '' },
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getAppPath: () => '', getVersion: () => '0.0.0', getPath: () => userData.path },
  dialog: {},
  shell: {},
  net: { fetch },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (data: Buffer) => data.toString(),
  },
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
}))
vi.mock('../src/main/platform', async (original) => ({ ...(await original<object>()), confirm }))

import { page, setStore, setWindow, store } from '../src/main/context'
import { registerAi } from '../src/main/ipc/ai'
import { Store } from '../src/main/store'

let t: ReturnType<typeof tempRepo>
let event: unknown
const ai = (request: AiRequest) => handlers.get('ai')!(event, request) as Promise<AiReply>
const addProvider = () =>
  ai({ op: 'add', provider: { name: 'P', api: 'openai-completions', baseUrl: 'https://api.example/v1', models: ['m'] } })
/** The next answers of the provider are this text. */
const answers = (text: string) =>
  fetch.mockImplementation(async () => {
    const chunk = JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })
    return new Response(`data: ${chunk}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  })
const sent = () => String(fetch.mock.calls.at(-1)![1].body)
const asked = () => confirm.mock.calls.map(([, message]) => message)
const COMMITTED = '把要提交的改动发给这个 AI 供应商？'
const MORE = '把这些内容发给这个 AI 供应商？'

beforeEach(async () => {
  t = tempRepo('nova-ai-')
  userData.path = t.base
  const frame = { url: page }
  const webContents = { mainFrame: frame, send: () => undefined, isDestroyed: () => false }
  event = { sender: webContents, senderFrame: frame }
  setWindow({ webContents, isDestroyed: () => false, setProgressBar: () => undefined } as never)
  setStore(new Store(join(t.base, 'nova.json')))
  await store.update((v) => void v.repos.push({ id: 'one', name: 'repo', path: t.repo, star: false }))
  registerAi()
  confirm.mockReset().mockResolvedValue(undefined)
  fetch.mockReset()
  answers('fine')
})
afterEach(() => t.done())

test('without a provider the page is sent to the settings', async () => {
  const hash = t.commit('first', { 'a.txt': 'a\n' })
  const reply = await ai({ op: 'explain', repo: 'one', job: 'j', target: { kind: 'commit', hash } })
  expect(reply.needsSetup).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})

test('explaining a commit leaves out what its secret files hold', async () => {
  // The first commit: it has no parent to compare with.
  const hash = t.commit('add settings', { '.env': 'TOKEN=hidden-value\n', 'a.txt': 'visible-value\n' })
  await addProvider()
  const reply = await ai({ op: 'explain', repo: 'one', job: 'j', target: { kind: 'commit', hash } })
  expect(reply.answer).toEqual({ text: 'fine', truncated: false })
  expect(sent()).toContain('visible-value')
  expect(sent()).toContain('add settings')
  expect(sent()).toContain('.env')
  expect(sent()).not.toContain('hidden-value')
})

test('a secret file is neither asked about nor sent', async () => {
  t.commit('first', { '.env': 'TOKEN=one\n' })
  t.put('.env', 'TOKEN=hidden-value\n')
  await addProvider()
  const target = { kind: 'file', path: '.env', side: 'work' } as const
  await expect(ai({ op: 'explain', repo: 'one', job: 'j', target })).rejects.toThrow(/密钥/)
  await expect(ai({ op: 'resolve', repo: 'one', job: 'j', path: '.env', fingerprint: 'x', block: 0 })).rejects.toThrow(/密钥/)
  expect(confirm).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

test('agreeing to send what is committed does not cover other content', async () => {
  const hash = t.commit('first', { 'a.txt': 'a\n' })
  t.put('a.txt', 'b\n')
  await addProvider()
  const review = () => ai({ op: 'review', repo: 'one', job: 'j', amend: false })
  const explain = () => ai({ op: 'explain', repo: 'one', job: 'j', target: { kind: 'commit', hash } })
  await review()
  await review()
  expect(asked()).toEqual([COMMITTED])
  await explain()
  await explain()
  await review()
  expect(asked()).toEqual([COMMITTED, MORE])
})

test('agreeing to the wider question covers what is committed too', async () => {
  const hash = t.commit('first', { 'a.txt': 'a\n' })
  t.put('a.txt', 'b\n')
  await addProvider()
  await ai({ op: 'explain', repo: 'one', job: 'j', target: { kind: 'commit', hash } })
  await ai({ op: 'review', repo: 'one', job: 'j', amend: false })
  expect(asked()).toEqual([MORE])
})

test('declining sends nothing, and the question comes again', async () => {
  const hash = t.commit('first', { 'a.txt': 'a\n' })
  await addProvider()
  confirm.mockRejectedValue(Error('declined'))
  const explain = () => ai({ op: 'explain', repo: 'one', job: 'j', target: { kind: 'commit', hash } })
  await expect(explain()).rejects.toThrow('declined')
  await expect(explain()).rejects.toThrow('declined')
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(fetch).not.toHaveBeenCalled()
})

test('a merge is suggested for the conflict asked about, from the file the page read', async () => {
  const text = (first: string, last: string) => `${first}\n1\n2\n3\n4\n5\n6\n7\n${last}\n`
  t.commit('base', { 'a.txt': text('top', 'bottom') })
  t.cli('checkout', '-qb', 'side')
  t.commit('theirs', { 'a.txt': text('top theirs', 'bottom theirs') })
  t.cli('checkout', '-q', 'main')
  t.commit('ours', { 'a.txt': text('top ours', 'bottom ours') })
  t.fails('merge', 'side')
  const conflict = await t.run({ op: 'conflict', path: 'a.txt' })
  if (conflict.kind !== 'text') throw Error('expected a text conflict')
  await addProvider()
  answers('<reason>both</reason>\n<result>\nbottom of both\n</result>')
  const request = { op: 'resolve', repo: 'one', job: 'j', path: 'a.txt', fingerprint: conflict.fingerprint, block: 1 } as const
  const reply = await ai(request)
  expect(reply.merge).toEqual({ reason: 'both', text: 'bottom of both\n' })
  // The second conflict, not the first one.
  expect(sent()).toContain('<ours>\\nbottom ours')
  expect(sent()).not.toContain('<ours>\\ntop ours')
  expect(asked()).toEqual([MORE])

  fetch.mockClear()
  await expect(ai({ ...request, fingerprint: 'stale' })).rejects.toThrow(/读取后变了/)
  await expect(ai({ ...request, block: 2 })).rejects.toThrow(/读取后变了/)
  expect(fetch).not.toHaveBeenCalled()
})

test('a dry request tells what would be sent, and sends and asks nothing', async () => {
  const hash = t.commit('first', { '.env': 'TOKEN=hidden-value\n', 'a.txt': 'visible-value\n' })
  await addProvider()
  const reply = await ai({ op: 'explain', repo: 'one', job: 'j', dry: true, target: { kind: 'commit', hash } })
  expect(reply.preview).toMatchObject({ provider: 'P', model: 'm', files: 2, hidden: 1 })
  expect(reply.preview!.prompt).toContain('visible-value')
  expect(reply.preview!.prompt).not.toContain('hidden-value')
  expect(confirm).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

test('an error is explained without saying where the repository is', async () => {
  await addProvider()
  const error = `fatal: not a git repository: ${t.repo}\\.git`
  const reply = await ai({ op: 'diagnose', error, job: 'j' })
  expect(reply.answer?.text).toBe('fine')
  expect(sent()).toContain('not a git repository: <repo>')
  expect(asked()).toEqual([MORE])
})

test('a summary covers what the branch added since it split, without secrets', async () => {
  t.commit('base', { 'a.txt': 'a\n' })
  t.cli('checkout', '-qb', 'side')
  t.commit('add the feature', { 'b.txt': 'visible-value\n', 'id_rsa': 'hidden-value\n' })
  t.cli('checkout', '-q', 'main')
  t.commit('unrelated work on main', { 'c.txt': 'elsewhere-value\n' })
  await addProvider()
  const request = { op: 'summary', repo: 'one', job: 'j', base: 'main', head: 'side', style: 'pr' } as const
  await ai(request)
  expect(sent()).toContain('add the feature')
  expect(sent()).toContain('visible-value')
  expect(sent()).not.toContain('hidden-value')
  expect(sent()).not.toContain('unrelated work on main')
  expect(sent()).not.toContain('elsewhere-value')
  await expect(ai({ ...request, head: 'main' })).rejects.toThrow(/没有可总结/)
})

test('a commit is split and a run of commits tidied from the answer', async () => {
  const first = t.commit('base', { 'z.txt': 'z\n' })
  const both = t.commit('two things', { 'a.txt': 'a\n', 'b.txt': 'b\n' })
  const fix = t.commit('fix typo', { 'a.txt': 'A\n' })
  await addProvider()
  const groups = [
    { message: 'add a', files: ['a.txt'] },
    { message: 'add b', files: ['b.txt'] },
  ]
  answers(JSON.stringify({ reason: 'two changes', groups }))
  const split = await ai({ op: 'split', repo: 'one', job: 'j', hash: both })
  expect(split).toMatchObject({ reason: 'two changes', groups })

  const commits = [
    { hash: both.slice(0, 10), action: 'pick' },
    { hash: fix.slice(0, 10), action: 'fixup' },
  ]
  answers(JSON.stringify({ reason: 'a fix of the one before', commits }))
  const tidy = await ai({ op: 'arrange', repo: 'one', job: 'j', hashes: [both, fix] })
  expect(tidy.plan).toEqual([
    { hash: both, action: 'pick' },
    { hash: fix, action: 'fixup' },
  ])
  expect(sent()).toContain('fix typo')
  await expect(ai({ op: 'split', repo: 'one', job: 'j', hash: first })).rejects.toThrow(/一个文件/)
})
