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
    accent: 'mist',
    historyLayout: 'bottom',
    historySplit: 45,
    primaryLang: 'zh',
    secondaryLang: 'off',
    undoKeep: 50,
    undoDays: 30,
    commitLint: false,
    mcp: false,
    mcpWrite: false,
    density: 'comfortable',
    wrap: true,
    split: false,
    accentColor: '#4f7a68',
    autoFetch: 0,
    fetchScope: 'current',
    pullMode: 'ff',
    prune: false,
    notify: true,
    edgeLight: true,
    ambient: true,
    closeAction: 'ask',
    material: 'solid',
  })
})
test('a profile that still names a background loads, and the choice is dropped', () => {
  const profile = new Store('nova.json').value
  const old = { ...profile, prefs: { ...profile.prefs, mica: true, backdrop: 'lake', transparency: 80 } }
  expect(JSON.parse(JSON.stringify(config.parse(old).prefs))).toEqual(profile.prefs)
})
test('saved language choices survive loading a profile with the new defaults', () => {
  const profile = new Store('nova.json').value
  expect(profile.prefs).toMatchObject({ primaryLang: 'zh', secondaryLang: 'off' })
  for (const langs of [
    { primaryLang: 'zh', secondaryLang: 'en' },
    { primaryLang: 'en', secondaryLang: 'zh' },
    { primaryLang: 'en', secondaryLang: 'off' },
  ]) {
    expect(config.parse({ ...profile, prefs: { ...profile.prefs, ...langs } }).prefs).toMatchObject(langs)
  }
})
test('the old default accent becomes the new one once; a later choice of it stays', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nova-store-'))
  try {
    const file = join(dir, 'nova.json')
    const prefs = { theme: 'dark', font: 13, left: 240, middle: 360, accent: 'violet', mica: true }
    const old = JSON.stringify({ prefs, git: '', repos: [], width: 1, height: 1 })
    await writeFile(file, old)
    const first = new Store(file)
    await first.load()
    expect(first.value.prefs).toMatchObject({ accent: 'mist' })
    // The file it replaced is kept as the backup.
    expect(await readFile(file + '.bak', 'utf8')).toBe(old)
    expect(JSON.parse(await readFile(file, 'utf8')).prefs.accent).toBe('mist')
    await first.update((v) => (v.prefs.accent = 'violet'))
    const second = new Store(file)
    await second.load()
    expect(second.value.prefs.accent).toBe('violet')
    // Other accents are a choice and never change.
    await writeFile(file, JSON.stringify({ prefs: { ...prefs, accent: 'green' }, git: '', repos: [], width: 1, height: 1 }))
    const green = new Store(file)
    await green.load()
    expect(green.value.prefs.accent).toBe('green')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test('diff lines start wrapping once in older profiles; turning it off afterwards stays', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nova-store-'))
  try {
    const file = join(dir, 'nova.json')
    const profile = new Store(file).value
    // A blue picked under revision 2 is a choice and survives the later revision.
    const prefs = { ...profile.prefs, wrap: false, accent: 'blue' }
    await writeFile(file, JSON.stringify({ ...profile, revision: 2, prefs }))
    const first = new Store(file)
    await first.load()
    expect(first.value.prefs).toMatchObject({ wrap: true, accent: 'blue' })
    await first.update((v) => (v.prefs.wrap = false))
    const second = new Store(file)
    await second.load()
    expect(second.value.prefs.wrap).toBe(false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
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
