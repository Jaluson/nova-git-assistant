import { test, expect } from 'vitest'
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/main/store'
import { Tasks, verifySource } from '../src/main/guard'
import { action, command, config } from '../src/shared/ipc'
test('IPC refuses other frames, foreign URLs, invalid hashes and settings', () => {
  const page = 'file:///app/index.html'
  expect(() => verifySource(false, page, page)).toThrow()
  expect(() => verifySource(true, page + '?x', page)).toThrow()
  verifySource(true, page, page)
  for (const bad of [
    { op: 'exec' },
    { op: 'stage', files: [] },
    { op: 'detail', hash: '--all' },
    { op: 'history', skip: -1, query: '' },
  ])
    expect(command.safeParse(bad).success).toBe(false)
  expect(action.safeParse({ op: 'prefs', prefs: { git: 'other' } }).success).toBe(false)
})
test('a preference update carries only the fields sent; old configs gain the new defaults', () => {
  // Defaults in the update would silently reset accent, wrap and split on every other save.
  expect(action.parse({ op: 'prefs', prefs: { density: 'compact' } })).toEqual({
    op: 'prefs',
    prefs: { density: 'compact' },
  })
  expect(action.safeParse({ op: 'prefs', prefs: { accent: 'pink' } }).success).toBe(false)
  const old = { theme: 'dark', font: 13, left: 240, middle: 360 }
  expect(config.parse({ prefs: old, git: '', repos: [], width: 1, height: 1 }).prefs).toEqual({
    ...old,
    accent: 'violet',
    primaryLang: 'zh',
    secondaryLang: 'en',
    undoKeep: 50,
    undoDays: 30,
    commitLint: false,
    density: 'comfortable',
    wrap: false,
    split: false,
    accentColor: '#6d5dfc',
    autoFetch: 0,
    fetchScope: 'current',
    pullMode: 'ff',
    prune: false,
    notify: true,
    mica: true,
  })
})
test('concurrent writes cannot overlap, cancellation releases task', async () => {
  const tasks = new Tasks()
  const first = tasks.run(
    'a',
    true,
    (signal) => new Promise<void>((resolve) => (signal.onabort = () => resolve())),
  )
  await expect(tasks.run('a', true, async () => 1)).rejects.toThrow()
  expect(await tasks.run('b', true, async () => 1)).toBe(1)
  tasks.cancel('a')
  await first
  expect(tasks.writing).toBe(false)
})
test('atomic configuration recovers from failed writes and corrupt data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nova-store-'))
  try {
    const root = join(dir, 'store')
    const file = join(root, 'nova.json')
    const store = new Store(file)
    await expect(store.update((v) => (v.width = 820))).rejects.toThrow()
    expect(store.value.width).toBe(1240)
    await mkdir(root)
    await Promise.all([store.update((v) => (v.width = 820)), store.update((v) => (v.height = 700))])
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ width: 820, height: 700 })
    await writeFile(file, 'bad')
    const recovered = new Store(file)
    await recovered.load()
    expect(recovered.warning).toContain('已恢复')
    expect(recovered.value.width).toBe(820)
    expect(await readFile(file, 'utf8')).toBe('bad')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
