import { afterEach, expect, it, vi } from 'vitest'
import { changeMarks, parseDiff } from '../src/renderer/src/diffParse'
import { accentVars, contrast } from '../src/renderer/src/accent'
import { MOTION, duration } from '../src/renderer/src/motion'
import { isProgressLine, errorText } from '../src/renderer/src/session'
import { readStored, writeStored } from '../src/renderer/src/persist'
import { refsKey } from '../src/renderer/src/WorkspaceDiff'
import { nameError, newTagError } from '../src/shared/names'
import type { Status } from '../src/shared/ipc'

afterEach(() => vi.unstubAllGlobals())

const diff = [
  'diff --git a/f b/f',
  '--- a/f',
  '+++ b/f',
  '@@ -1,4 +1,5 @@',
  ' keep',
  '-old',
  '+new',
  '+extra',
  ' tail',
].join('\n')

it('places change marks from parsed rows, not from the layout', () => {
  const parsed = parseDiff(diff)
  const unified = changeMarks(parsed, false)
  expect(unified.map((m) => m.kind)).toEqual(['del', 'add'])
  expect(unified[1].height).toBeGreaterThan(unified[0].height)
  for (const m of unified) expect(m.top + m.height).toBeLessThanOrEqual(1)
  // A folded hunk contributes no change rows.
  expect(changeMarks(parsed, false, new Set([0]))).toEqual([])
  // In split view the paired delete/add is one modified row.
  expect(changeMarks(parsed, true).map((m) => m.kind)).toContain('mod')
})

it('chooses a readable text color for any accent', () => {
  expect(accentVars('#ffffff')['--accent-fg']).toBe('#14121f')
  expect(accentVars('#101010')['--accent-fg']).toBe('#ffffff')
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0)
  for (const c of ['#2f6fed', '#e5484d', '#f5d90a', '#30a46c'])
    expect(contrast(c, accentVars(c)['--accent-fg'])).toBeGreaterThan(3)
})

it('explains invalid branch and remote names in Chinese', () => {
  expect(nameError('feature/ok')).toBe('')
  expect(nameError('')).toBe('')
  for (const bad of ['a b', '-x', 'a..b', 'a.lock', 'a~1', 'a/', '/a'])
    expect(nameError(bad), JSON.stringify(bad)).not.toBe('')
})

it('explains why a new tag name is refused', () => {
  const existing = { tags: ['v1.0'], branches: ['main', 'release', 'origin/main'] }
  expect(newTagError('origin/main', existing)).toMatch(/同名分支/)
  expect(newTagError('v1.1', existing)).toBe('')
  expect(newTagError('', existing)).toBe('')
  expect(newTagError('v1.0', existing)).toBe('已有同名标签')
  expect(newTagError('release', existing)).toMatch(/同名分支/)
  expect(newTagError('a b', existing)).toBe(nameError('a b'))
  expect(newTagError('release/1', existing)).toBe('')
})

it('keeps motion tokens and drops them to zero for reduced motion', () => {
  expect(MOTION.fast).toBeLessThan(MOTION.base)
  expect(MOTION.base).toBeLessThan(MOTION.slow)
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }))
  expect(duration(MOTION.slow)).toBe(0)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  expect(duration(MOTION.slow)).toBe(MOTION.slow)
})

it('treats percentage ticks as progress but keeps the final line', () => {
  expect(isProgressLine('Receiving objects:  45% (9/20)')).toBe(true)
  expect(isProgressLine('Receiving objects: 100% (20/20), done.')).toBe(false)
  expect(isProgressLine('Cloning into x...')).toBe(false)
  expect(errorText(new Error("Error invoking remote method 'run': Error: 没有选中"))).toBe('没有选中')
})

it('reads stored values only when they have the expected type', () => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  })
  expect(readStored('a', 1)).toBe(1)
  writeStored('a', 5)
  expect(readStored('a', 1)).toBe(5)
  writeStored('a', 'text')
  expect(readStored('a', 1)).toBe(1)
  data.set('nova:b', '{broken')
  expect(readStored('b', { x: 1 })).toEqual({ x: 1 })
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('full')
    },
  })
  expect(readStored('a', 7)).toBe(7)
  expect(() => writeStored('a', 1)).not.toThrow()
})

it('keeps the history key stable across changes that do not touch refs', () => {
  const base = {
    head: 'abc',
    branch: 'main',
    upstream: 'origin/main',
    branches: [{ name: 'main', upstream: 'origin/main', ahead: 0, behind: 0, date: 'x', merged: false, remote: false }],
    tags: [],
    remotes: [],
    changes: [],
  } as unknown as Status
  const edited = { ...base, changes: [{ path: 'a', index: ' ', work: 'M' }] } as unknown as Status
  expect(refsKey(edited)).toBe(refsKey(base))
  expect(refsKey({ ...base, head: 'def' })).not.toBe(refsKey(base))
})
