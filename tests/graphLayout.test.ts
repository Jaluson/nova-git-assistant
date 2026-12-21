import { describe, expect, it } from 'vitest'
import { commitGraph, layoutGraph, placeholderLayout, type GraphInput } from '../src/renderer/src/commitGraph'

/** "hash parent... | refs" per line, newest first. */
function list(...lines: string[]): GraphInput[] {
  return lines.map((line) => {
    const [ids, refs] = line.split('|')
    const [hash, ...parents] = ids.trim().split(' ')
    return { hash, parents, refs: refs?.trim() ?? '' }
  })
}
const colorOfCommit = (layout: ReturnType<typeof layoutGraph>, i: number) => layout.rows[i].colors[layout.rows[i].lane]

// Two branches (main, feature) that fork from base, then a merge.
const history = list(
  'm a b | HEAD -> main',
  'b c | feature',
  'a c',
  'c d',
  'd e',
  'e',
)

describe('stable colors', () => {
  it('gives the checked-out branch the accent lane and keeps a lane to one color', () => {
    const layout = layoutGraph(history)
    expect(colorOfCommit(layout, 0)).toBe(0)
    // a is the first parent of m: same lane, same color
    expect(colorOfCommit(layout, 2)).toBe(0)
    // feature is its own branch: not the accent color
    expect(colorOfCommit(layout, 1)).not.toBe(0)
    expect(layout.colors).toEqual(layout.rows.map((r) => r.colors))
  })

  it('colors one branch the same on two layouts, whatever lane it lands in', () => {
    const a = layoutGraph(list('x y | feature', 'y z', 'z'))
    const b = layoutGraph(list('w v | other', 'v u', 'u', 'x y | feature', 'y z', 'z'))
    expect(colorOfCommit(a, 0)).toBe(colorOfCommit(b, 3))
    // the lane number differs (here both 0, so also check a layout where it is not)
    const c = layoutGraph(list('m1 p q | HEAD -> main', 'p r', 'x y | feature', 'q r', 'y r', 'r'))
    const d = layoutGraph(list('x y | feature', 'y r', 'r'))
    expect(c.rows[2].lane).not.toBe(d.rows[0].lane)
    expect(colorOfCommit(c, 2)).toBe(colorOfCommit(d, 0))
  })

  it('names a lane opened by a merge after the merged tip, or its hash when undecorated', () => {
    const named = layoutGraph(list('m a b | HEAD -> main', 'a r', 'b r | topic', 'r'))
    const alone = layoutGraph(list('x y | topic', 'y r', 'r'))
    expect(colorOfCommit(named, 2)).toBe(colorOfCommit(alone, 0))
    const bare = layoutGraph(list('m a b | HEAD -> main', 'a r', 'b r', 'r'))
    expect(bare.rows[0].colors[bare.rows[0].targets[1]]).toBe(bare.rows[2].colors[bare.rows[2].lane])
  })

  it('does not change colors of rows already shown when the next page is appended', () => {
    const full: GraphInput[] = []
    // a main line with a side branch that merges back in, 40 commits
    for (let i = 0; i < 40; i++) {
      const parents = [`c${i + 1}`]
      if (i % 8 === 0 && i + 3 < 40) parents.push(`s${i}`)
      full.push({ hash: `c${i}`, parents: i === 39 ? [] : parents, refs: i === 0 ? 'HEAD -> main' : '' })
      if (i % 8 === 1 && i + 3 < 40) full.push({ hash: `s${i - 1}`, parents: [`c${i + 3}`], refs: '' })
    }
    const page = full.slice(0, 20)
    const first = layoutGraph(page)
    const more = layoutGraph(full.slice(0, 40))
    for (let i = 0; i < 20; i++) {
      expect(more.rows[i].colors[more.rows[i].lane]).toBe(first.rows[i].colors[first.rows[i].lane])
      expect(more.rows[i].lane).toBe(first.rows[i].lane)
    }
  })

  it('is the same after a refresh that adds a commit on top', () => {
    const before = layoutGraph(history)
    const after = layoutGraph([{ hash: 'n', parents: ['m'], refs: 'HEAD -> main' }, ...history.map((c, i) => (i === 0 ? { ...c, refs: '' } : c))])
    for (let i = 0; i < history.length; i++) expect(colorOfCommit(after, i + 1)).toBe(colorOfCommit(before, i))
  })
})

describe('commit graph rows', () => {
  it('keeps the plain graph shape', () => {
    const { rows } = commitGraph(history)
    expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 1, 1, 1])
    expect(rows.every((r) => r.colors.length >= r.lane + 1)).toBe(true)
  })
})

describe('folding', () => {
  const line = (n: number, prefix = 'c') => Array.from({ length: n }, (_, i) => `${prefix}${i} ${prefix}${i + 1}`)

  it('folds a plain run of four or more and keeps the ends', () => {
    // tip (decorated) + 6 plain commits + root
    const commits = list('t c0 | HEAD -> main', ...line(6), 'c6')
    const layout = layoutGraph(commits, true)
    expect(layout.items).toEqual([
      { kind: 'commit', index: 0 },
      { kind: 'fold', from: 1, to: 6, count: 6 },
      { kind: 'commit', index: 7 },
    ])
  })

  it('does not fold fewer than four, or when collapse is off', () => {
    const commits = list('t c0 | HEAD -> main', ...line(3), 'c3', 'c4')
    expect(layoutGraph(commits, true).items.filter((i) => i.kind === 'fold')).toHaveLength(0)
    const long = list('t c0 | HEAD -> main', ...line(8), 'c8')
    expect(layoutGraph(long, false).items).toHaveLength(long.length)
  })

  it('breaks a run at a ref, at HEAD and at merges or forks', () => {
    const commits = list('t c0 | HEAD -> main', ...line(5), 'c5 c6 side', 'c6 c7 | v1', 'side c7', ...line(6, 'd').map((l) => l.replace('d0', 'c7')), 'd6')
    const layout = layoutGraph(commits, true)
    const folds = layout.items.filter((i) => i.kind === 'fold')
    // the first run c0..c4 is plain; c5 (merge) and c6 (decorated) are not
    expect(folds[0]).toMatchObject({ from: 1, to: 5 })
    for (const f of folds) for (let i = f.from; i <= f.to; i++) expect(commits[i].refs).toBe('')
    for (const f of folds) for (let i = f.from; i <= f.to; i++) expect(commits[i].parents.length).toBe(1)
  })

  it('leaves a fold open when its first index is in unfold, and keeps rows for every commit', () => {
    const commits = list('t c0 | HEAD -> main', ...line(6), 'c6')
    const open = layoutGraph(commits, true, new Set([1]))
    expect(open.items).toHaveLength(commits.length)
    expect(open.rows).toHaveLength(commits.length)
    // folded or not the lines of every commit are the same
    expect(layoutGraph(commits, true).rows).toEqual(open.rows)
  })

  it('does not fold across other lanes starting or ending', () => {
    // lane 1 starts at x and merges into the main lane at y; the main lane commits between are on lane 0
    const commits = list('t c0 | HEAD -> main', 'c0 c1', 'x c3 | other', 'c1 c2', 'c2 c3', 'c3 c4', 'c4')
    const layout = layoutGraph(commits, true)
    for (const item of layout.items) if (item.kind === 'fold') for (let i = item.from; i <= item.to; i++) expect(layout.rows[i].lane).toBe(layout.rows[item.from].lane)
  })
})

describe('placeholder layout', () => {
  it('is never empty and reuses rows of unchanged commits', () => {
    const before = layoutGraph(history)
    const next = [...history, { hash: 'z', parents: [], refs: '' }]
    const holder = placeholderLayout(next, { list: history, layout: before })
    expect(holder.rows).toHaveLength(next.length)
    expect(holder.rows[2]).toBe(before.rows[2])
    expect(holder.items).toHaveLength(next.length)
    expect(placeholderLayout(next).rows.every(Boolean)).toBe(true)
  })
})

describe('performance', () => {
  it('lays out 100000 commits quickly', () => {
    const commits: GraphInput[] = []
    const n = 100_000
    for (let i = 0; i < n; i++) {
      const parents = i === n - 1 ? [] : [`h${i + 1}`]
      // a merge from a short side branch every 20 commits
      if (i % 20 === 0 && i + 5 < n) parents.push(`h${i + 5}`)
      commits.push({ hash: `h${i}`, parents, refs: i === 0 ? 'HEAD -> main, origin/main' : i % 500 === 0 ? 'tag: v' + i : '' })
    }
    const t0 = performance.now()
    const layout = layoutGraph(commits, true)
    const ms = performance.now() - t0
    console.log(`layoutGraph(100000 commits, collapse) took ${ms.toFixed(0)} ms, ${layout.items.length} items, width ${layout.width}`)
    expect(layout.rows).toHaveLength(n)
    // The target is 300 ms; the assertion is loose so a busy machine does not make the test flaky.
    expect(ms).toBeLessThan(3000)
  })
})
