import { expect, test } from 'vitest'
import { groupNames, passes, planBatch, pool } from '../src/shared/batch'
import { action, config, type Repo, type Summary } from '../src/shared/ipc'
import { upstreamRemote } from '../src/main/git'
import { groupSections } from '../src/renderer/src/repoList'

const repo = (id: string, extra: Partial<Repo> = {}): Repo => ({ id, name: id, path: 'C:\\' + id, star: false, ...extra })
const sum = (extra: Partial<Summary> = {}): Summary => ({
  branch: 'main',
  detached: false,
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  changes: 0,
  tracked: 0,
  conflicts: 0,
  remote: 'origin',
  ...extra,
})

test('a batch Fetch runs wherever there is a remote; gone, busy and unread repositories say why not', () => {
  const repos = [repo('a'), repo('b'), repo('c'), repo('d'), repo('e')]
  const steps = planBatch(
    'fetch',
    repos,
    { a: sum(), b: sum({ remote: '' }), d: sum(), e: sum({ upstream: '', remote: 'up' }) },
    ['c'],
    { d: '提交' },
  )
  expect(steps.map((s) => s.command ?? s.skip)).toEqual([
    { op: 'fetch', remote: 'origin' },
    '没有远程仓库',
    '目录已移动或删除',
    '正在执行其他操作',
    { op: 'fetch', remote: 'up' },
  ])
})

test('a batch Pull only fast-forwards clean branches that track an upstream', () => {
  const repos = ['ok', 'dirty', 'untracked', 'conflict', 'detached', 'loose'].map((id) => repo(id))
  const steps = planBatch('pull', repos, {
    ok: sum({ behind: 2 }),
    dirty: sum({ changes: 1, tracked: 1 }),
    untracked: sum({ changes: 3, tracked: 0 }),
    conflict: sum({ changes: 1, tracked: 1, conflicts: 1 }),
    detached: sum({ detached: true, branch: '' }),
    loose: sum({ upstream: '' }),
  })
  expect(steps.map((s) => s.command?.op ?? s.skip)).toEqual([
    'pull',
    '有未提交的已跟踪更改',
    'pull',
    '有未解决的冲突',
    '处于分离 HEAD',
    '当前分支没有上游',
  ])
  expect(steps[0].detail).toBe('main ← origin/main')
})

test('a batch Push only sends branches that are ahead of their upstream, and says where each goes', () => {
  const steps = planBatch('push', [repo('a'), repo('b'), repo('c')], {
    a: sum({ ahead: 3, behind: 1, branch: 'feature', upstream: 'origin/feature' }),
    b: sum(),
    c: sum({ ahead: 1, upstream: '' }),
  })
  expect(steps.map((s) => s.command?.op ?? s.skip)).toEqual(['push', '没有需要推送的提交', '当前分支没有上游'])
  expect(steps[0].detail).toBe('feature → origin/feature（3 个提交，落后 1）')
})

test('overview filters, and groups sorted by name', () => {
  const s = sum({ changes: 1, ahead: 2 })
  expect(passes('changes', repo('a'), s, false, false)).toBe(true)
  expect(passes('behind', repo('a'), s, false, false)).toBe(false)
  expect(passes('star', repo('a', { star: true }), undefined, false, false)).toBe(true)
  expect(passes('problem', repo('a'), undefined, false, true)).toBe(true)
  expect(passes('problem', repo('a'), sum({ conflicts: 1 }), false, false)).toBe(true)
  expect(passes('problem', repo('a'), sum(), true, false)).toBe(true)
  expect(passes('problem', repo('a'), sum(), false, false)).toBe(false)
  expect(groupNames([repo('a', { group: 'Work' }), repo('b'), repo('c', { group: 'Apps' }), repo('d', { group: 'Work' })])).toEqual(
    ['Apps', 'Work'],
  )
})

test('pool keeps order and never runs more than its limit at once', async () => {
  let running = 0
  let peak = 0
  const out = await pool([5, 1, 4, 2, 3, 0], 2, async (n) => {
    peak = Math.max(peak, ++running)
    await new Promise((r) => setTimeout(r, n * 3))
    running--
    return n * 10
  })
  expect(out).toEqual([50, 10, 40, 20, 30, 0])
  expect(peak).toBe(2)
})

test('the upstream decides the remote; the longest matching remote name wins', () => {
  expect(upstreamRemote('origin/main', ['origin', 'up'])).toBe('origin')
  expect(upstreamRemote('team/a/main', ['team', 'team/a'])).toBe('team/a')
  expect(upstreamRemote('', ['up', 'origin'])).toBe('origin')
  expect(upstreamRemote('', ['up'])).toBe('up')
  expect(upstreamRemote('', [])).toBe('')
})

test('lists split into starred, one section per group, then the rest, keeping order inside each', () => {
  const list = [repo('a'), repo('b', { group: 'Z' }), repo('c', { star: true, group: 'Z' }), repo('d', { group: 'A' }), repo('e')]
  expect(groupSections(list).map((s) => [s.title, s.repos.map((r) => r.id).join('')])).toEqual([
    ['收藏', 'c'],
    ['A', 'd'],
    ['Z', 'b'],
    ['未分组', 'ae'],
  ])
  expect(groupSections([repo('a')]).map((s) => s.title)).toEqual(['最近仓库'])
})

test('group names are short, single-line and trimmed; old configs load without groups', () => {
  const ok = action.safeParse({ op: 'group', ids: ['a'], group: '  前端  ' })
  expect(ok.success && ok.data.op === 'group' && ok.data.group).toBe('前端')
  expect(action.safeParse({ op: 'group', ids: ['a'], group: '' }).success).toBe(true)
  expect(action.safeParse({ op: 'group', ids: ['a'], group: 'a\nb' }).success).toBe(false)
  expect(action.safeParse({ op: 'group', ids: ['a'], group: 'x'.repeat(41) }).success).toBe(false)
  expect(action.safeParse({ op: 'group', ids: [], group: 'x' }).success).toBe(false)
  expect(action.safeParse({ op: 'addMany', paths: [] }).success).toBe(false)
  const old = config.parse({
    prefs: { theme: 'system', font: 13, left: 240, middle: 360 },
    git: '',
    repos: [{ id: 'a', name: 'a', path: 'a', star: false }],
    width: 1,
    height: 1,
  })
  expect(old.repos[0].group).toBeUndefined()
  expect(old.prefs.fetchScope).toBe('current')
})
