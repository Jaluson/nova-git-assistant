// Tidying a range with merges in it: the merges stay, with what was settled by hand in them.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { repo, root, cli, run, commit, head, planOf, picks, c, conflictingRepo, finishRebase, inProgress, type S } from '../helpers/rewrite'

/** On the five commits: `s1` on a side branch, `m1` on main, their merge (which also adds hand.txt), then `t1`. */
function forked() {
  cli(repo, 'switch', '-qc', 'side')
  const s1 = commit({ 'side.txt': 's\n' }, 's1')
  cli(repo, 'switch', '-q', 'main')
  const m1 = commit({ 'main.txt': 'm\n' }, 'm1')
  cli(repo, 'merge', '-q', '--no-ff', '--no-commit', 'side')
  const merge = commit({ 'hand.txt': 'by hand\n' }, 'merge side')
  const t1 = commit({ 't.txt': 't\n' }, 't1')
  return { s1, m1, merge, t1, all: [...c, s1, m1, merge, t1] }
}
const change = (all: string[], ...edits: S[]) => planOf(all.map((hash): S => edits.find((e) => e[0] === hash) ?? [hash, 'pick']))
const graph = () => cli(repo, 'log', '--topo-order', '--format=%s|%P', `${root}..HEAD`).split('\n').map((l) => l.split('|') as [string, string])
const mergesIn = () => graph().filter(([, parents]) => parents.includes(' ')).map(([subject]) => subject)
const has = (file: string) => existsSync(join(repo, file))
const tree = () => cli(repo, 'rev-parse', 'HEAD^{tree}')

let k: ReturnType<typeof forked>
beforeEach(() => {
  k = forked()
})

test('rewording a commit under a merge keeps the merge and its files', async () => {
  const before = tree()
  await run({ op: 'rewrite', plan: change(k.all, [c[1]!, 'reword', 'c2, reworded']) })
  expect(tree()).toBe(before)
  expect(mergesIn()).toEqual(['merge side'])
  expect(graph().map(([s]) => s)).toContain('c2, reworded')
  expect(cli(repo, 'log', '-1', '--format=%s', 'side')).toBe('s1')
  expect(cli(repo, 'merge-base', '--is-ancestor', 'side', 'HEAD')).toBe('')
})

test('dropping a commit of a merged side takes its change out of the merge and nothing else', async () => {
  await run({ op: 'rewrite', plan: change(k.all, [k.s1, 'drop']) })
  expect(has('side.txt')).toBe(false)
  expect(has('hand.txt') && has('main.txt') && has('t.txt')).toBe(true)
  expect(mergesIn()).toEqual(['merge side'])
})

test('a merge can be renamed, take a fixup, or be dropped with its side', async () => {
  await run({ op: 'rewrite', plan: change(k.all, [k.merge, 'reword', 'joined'], [k.t1, 'fixup']) })
  expect(cli(repo, 'log', '-1', '--format=%s')).toBe('joined')
  expect(cli(repo, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ')).toHaveLength(3)
  const now = cli(repo, 'rev-list', '--reverse', '--topo-order', `${root}..HEAD`).split('\n')
  await run({ op: 'rewrite', plan: change(now, [head(), 'drop']) })
  expect(mergesIn()).toEqual([])
  expect(has('side.txt')).toBe(false)
  expect(has('main.txt')).toBe(true)
})

test('nothing moves across a merge or a fork, and a merge is never folded', async () => {
  const tip = head()
  const swapped = planOf(picks([...c, k.s1, k.merge, k.m1, k.t1]))
  await expect(run({ op: 'rewrite', plan: swapped })).rejects.toThrow('不能越过')
  await expect(run({ op: 'rewrite', plan: change(k.all, [k.merge, 'fixup']) })).rejects.toThrow('合并提交不能压缩或并入')
  expect(head()).toBe(tip)
})

test('splitting a commit under a merge leaves the merge in place', async () => {
  const both = commit({ 'g1.txt': '1\n', 'g2.txt': '2\n' }, 'both')
  cli(repo, 'switch', '-qc', 'later', k.merge)
  commit({ 'l.txt': 'l\n' }, 'l1')
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'merge', '-q', '--no-ff', '-m', 'merge later', 'later')
  const before = tree()
  await run({ op: 'splitCommit', hash: both, head: head(), groups: [{ files: ['g1.txt'], message: 'g1' }, { files: ['g2.txt'], message: 'g2' }] })
  expect(tree()).toBe(before)
  expect(mergesIn()).toEqual(['merge later', 'merge side'])
})

test('a conflicting reorder runs as a rebase that makes the merge again, keeping what was added by hand', async () => {
  cli(repo, 'reset', '-q', '--hard', c[4]!)
  const x = conflictingRepo()
  cli(repo, 'switch', '-qc', 'other', x.q)
  const o = commit({ 'o.txt': 'o\n' }, 'o1')
  cli(repo, 'switch', '-q', 'main')
  cli(repo, 'merge', '-q', '--no-ff', '--no-commit', 'other')
  commit({ 'hand.txt': 'by hand\n' }, 'merge other')
  const all = [x.x1, x.x2, x.p, x.q, x.r, o, head()]
  const plan = planOf(picks([x.x2, x.x1, ...all.slice(2)]), { base: x.base })
  expect(await run({ op: 'rewrite', plan })).toContain('冲突')
  expect(inProgress()).toBe(true)
  await finishRebase()
  expect(mergesIn()).toEqual(['merge other'])
  expect(has('o.txt') && has('r.txt') && has('hand.txt')).toBe(true)
  expect(cli(repo, 'log', '--format=%s', `${x.base}..HEAD~1^`).split('\n')).toEqual(['q', 'p', 'x1', 'x2'])
})
