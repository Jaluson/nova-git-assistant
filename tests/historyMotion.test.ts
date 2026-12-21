import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  collapseInto,
  flipChildren,
  freshKeys,
  motionKeys,
  parseTranslate,
  popIn,
  popOrigin,
  slideIn,
  slideOut,
  springTo,
  stagger,
  staggerMs,
} from '../src/renderer/src/history/motion'
import {
  addCoAuthor,
  applyType,
  coAuthorLine,
  coAuthorsOf,
  distinctAuthors,
  lintMessage,
  parseConventional,
  suggestTypes,
} from '../src/renderer/src/commitMessage'

// The suite runs in node: elements are small fakes that record what is animated.
function fakeElement(rect = { left: 0, top: 0, width: 100, height: 20 }) {
  const calls: { frames: Keyframe[]; options: KeyframeAnimationOptions }[] = []
  const el = {
    calls,
    rect: { ...rect },
    getBoundingClientRect() {
      return { ...this.rect, right: this.rect.left + this.rect.width, bottom: this.rect.top + this.rect.height, x: this.rect.left, y: this.rect.top }
    },
    animate(frames: Keyframe[], options: KeyframeAnimationOptions) {
      calls.push({ frames, options })
      return { finished: Promise.resolve(), cancel: vi.fn() }
    },
  }
  return el as unknown as HTMLElement & { calls: typeof calls; rect: typeof rect }
}

const setReduced = (reduce: boolean) =>
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce'), addEventListener() {}, removeEventListener() {} }))

beforeEach(() => setReduced(false))
afterEach(() => vi.unstubAllGlobals())

describe('under reduced motion', () => {
  beforeEach(() => setReduced(true))
  it('creates no animation and resolves at once', async () => {
    const a = fakeElement()
    const b = fakeElement()
    await springTo(a, { y: 10 })
    await popIn(a)
    await slideIn(a)
    await slideOut(a)
    await collapseInto([a], b)
    expect(a.calls).toHaveLength(0)
    expect(b.calls).toHaveLength(0)
  })
  it('does not move rows on a FLIP step', () => {
    const row = fakeElement()
    const box = fakeElement({ left: 0, top: 0, width: 300, height: 400 }) as unknown as HTMLElement
    ;(box as unknown as { querySelectorAll: () => HTMLElement[] }).querySelectorAll = () => [row]
    flipChildren(box)
    row.rect.top = 60
    flipChildren(box)
    expect(row.calls).toHaveLength(0)
  })
  it('has no stagger delay', () => {
    expect(staggerMs(7)).toBe(0)
    expect((stagger(7) as Record<string, string>)['--stagger']).toBe('0ms')
  })
})

describe('with motion', () => {
  it('springs from a pose to rest', async () => {
    const el = fakeElement()
    await springTo(el, { x: 10, scale: 0.5, opacity: 0 })
    expect(el.calls).toHaveLength(1)
    const [from, to] = el.calls[0].frames
    expect(from.transform).toBe('translate(10px, 0px) scale(0.5)')
    expect(from.opacity).toBe(0)
    expect(to.transform).toBe('none')
    expect(el.calls[0].options.easing).toMatch(/^linear\(/)
  })
  it('collapses rows towards the target, then settles the target', async () => {
    const target = fakeElement({ left: 0, top: 0, width: 100, height: 20 })
    const row = fakeElement({ left: 0, top: 100, width: 100, height: 20 })
    await collapseInto([row], target)
    expect(row.calls[0].options.fill).toBe('forwards')
    expect(row.calls[0].frames[1].transform).toContain('translate(0px, -100px)')
    expect(target.calls).toHaveLength(1)
    expect(target.calls[0].frames[0].transform).toContain('scale(1.03)')
  })
  it('slides a dropped row left and keeps it hidden', async () => {
    const row = fakeElement()
    await slideOut(row)
    expect(row.calls[0].frames[1]).toMatchObject({ opacity: 0 })
    expect(String(row.calls[0].frames[1].transform)).toContain('-')
    expect(row.calls[0].options.fill).toBe('forwards')
  })
  it('only animates transform and opacity', async () => {
    const el = fakeElement()
    await slideIn(el, 'bottom')
    await popIn(el)
    for (const call of el.calls) for (const f of call.frames) expect(Object.keys(f).filter((k) => k !== 'offset' && k !== 'easing').sort()).toEqual(['opacity', 'transform'])
  })
  it('FLIP: moves a visible row from its old place, once it has been seen', () => {
    vi.stubGlobal('getComputedStyle', () => ({ transform: 'none' }))
    const row = fakeElement({ left: 0, top: 40, width: 100, height: 20 })
    const far = fakeElement({ left: 0, top: 5000, width: 100, height: 20 })
    const box = fakeElement({ left: 0, top: 0, width: 300, height: 400 }) as unknown as HTMLElement & {
      scrollTop: number
      scrollLeft: number
    }
    box.scrollTop = 0
    box.scrollLeft = 0
    box.querySelectorAll = (() => [row, far]) as unknown as typeof box.querySelectorAll
    flipChildren(box) // first sight: recorded only
    expect(row.calls).toHaveLength(0)
    row.rect.top = 100
    far.rect.top = 6000
    flipChildren(box)
    expect(row.calls).toHaveLength(1)
    expect(row.calls[0].frames[0].transform).toBe('translate(0px, -60px)')
    expect(far.calls).toHaveLength(0) // off screen before and after
  })
  it('FLIP: an interrupted move starts from where the row is', async () => {
    const row = fakeElement({ left: 0, top: 0, width: 100, height: 20 })
    const box = fakeElement({ left: 0, top: 0, width: 300, height: 400 }) as unknown as HTMLElement & {
      scrollTop: number
      scrollLeft: number
    }
    box.scrollTop = 0
    box.scrollLeft = 0
    box.querySelectorAll = (() => [row]) as unknown as typeof box.querySelectorAll
    vi.stubGlobal('getComputedStyle', () => ({ transform: 'none' }))
    flipChildren(box)
    row.rect.top = 100
    // The first move (to y=100) is still in flight; the row is drawn 30px above its layout place.
    row.animate = ((frames: Keyframe[], options: KeyframeAnimationOptions) => {
      row.calls.push({ frames, options })
      return { finished: new Promise(() => {}), cancel() {} }
    }) as typeof row.animate
    flipChildren(box)
    vi.stubGlobal('getComputedStyle', () => ({ transform: 'matrix(1, 0, 0, 1, 0, -30)' }))
    // Layout moves on to y=150; the measured rect includes the -30 of the running transform.
    row.rect.top = 120
    flipChildren(box)
    // Start = old layout (100) + in-flight (-30) - new layout (150).
    const last = row.calls.at(-1)!
    expect(last.frames[0].transform).toBe('translate(0px, -80px)')
  })
  it('parses a computed translation', () => {
    expect(parseTranslate('none')).toEqual({ x: 0, y: 0 })
    expect(parseTranslate('matrix(1, 0, 0, 1, 4, -12)')).toEqual({ x: 4, y: -12 })
  })
  it('caps the stagger at 10 steps of 30ms', () => {
    expect(staggerMs(0)).toBe(0)
    expect(staggerMs(3)).toBe(90)
    expect(staggerMs(10)).toBe(300)
    expect(staggerMs(99)).toBe(300)
    expect((stagger(99) as Record<string, string>)['--stagger']).toBe('300ms')
  })
  it('places the hover card origin at its anchor', () => {
    const r = (left: number, top: number, width: number, height: number) => ({ left, top, width, height }) as DOMRect
    expect(popOrigin(r(0, 0, 100, 20), r(0, 30, 200, 100))).toBe('50px 0px')
  })
})

describe('enter highlight', () => {
  it('marks nothing on the first list or after an empty one', () => {
    expect(freshKeys(undefined, ['a', 'b'])).toEqual([])
    expect(freshKeys([], ['a', 'b'])).toEqual([])
  })
  it('marks commits added in front, not rows appended by paging', () => {
    expect(freshKeys(['b', 'c'], ['a', 'b', 'c'])).toEqual(['a'])
    expect(freshKeys(['a', 'b'], ['a', 'b', 'c', 'd'])).toEqual([])
  })
  it('marks nothing when the list was replaced (a filter) or the head vanished', () => {
    expect(freshKeys(['a', 'b'], ['x', 'y'])).toEqual([])
    expect(freshKeys(['a', 'b'], ['b'])).toEqual([])
  })
  it('does not mark old rows that moved to the front', () => {
    expect(freshKeys(['b', 'a'], ['a', 'b'])).toEqual([])
  })
})

describe('commit message helpers', () => {
  it('parses Conventional Commits headers', () => {
    expect(parseConventional('feat(ui)!: add x')).toEqual({ valid: true, type: 'feat', scope: 'ui', breaking: true, description: 'add x' })
    expect(parseConventional('add x').valid).toBe(false)
    expect(parseConventional('fix:').description).toBe('')
  })
  it('lints the subject', () => {
    expect(lintMessage('')).toEqual([])
    expect(lintMessage('add x').map((h) => h.code)).toEqual(['missingType'])
    expect(lintMessage('feat: add x')).toEqual([])
    expect(lintMessage('Feat: add x').map((h) => h.code)).toContain('uppercaseType')
    expect(lintMessage('wip: add x').map((h) => h.code)).toEqual(['unknownType'])
    expect(lintMessage('feat:').map((h) => h.code)).toContain('emptyDescription')
    expect(lintMessage('feat: done.').map((h) => h.code)).toContain('trailingPeriod')
    expect(lintMessage('feat: ' + 'x'.repeat(50)).map((h) => h.code)).toContain('longish')
    expect(lintMessage('feat: ' + 'x'.repeat(70)).map((h) => h.code)).toContain('tooLong')
  })
  it('sets and replaces the type, keeping scope and body', () => {
    expect(applyType('add x', 'feat')).toBe('feat: add x')
    expect(applyType('fix(ui)!: add x\n\nbody', 'feat')).toBe('feat(ui)!: add x\n\nbody')
    expect(applyType('', 'fix')).toBe('fix: ')
  })
  it('suggests types from paths', () => {
    expect(suggestTypes([])).toEqual([])
    expect(suggestTypes(['README.md', 'docs/a.md'])).toEqual(['docs'])
    expect(suggestTypes(['tests/a.test.ts'])).toEqual(['test'])
    expect(suggestTypes(['package.json'])).toEqual(['chore', 'build'])
    expect(suggestTypes(['src/a.ts', 'README.md'])).toEqual(['feat', 'fix'])
  })
  it('adds a co-author trailer once', () => {
    const person = { name: 'Ada', email: 'ada@x.org' }
    const one = addCoAuthor('feat: x\n\nbody', person)
    expect(one).toBe('feat: x\n\nbody\n\nCo-authored-by: Ada <ada@x.org>')
    expect(addCoAuthor(one, { name: 'Ada L', email: 'ADA@x.org' })).toBe(one)
    const two = addCoAuthor(one, { name: 'Bob', email: 'bob@x.org' })
    expect(two.endsWith('Co-authored-by: Ada <ada@x.org>\nCo-authored-by: Bob <bob@x.org>')).toBe(true)
    expect(coAuthorsOf(two).map((p) => p.name)).toEqual(['Ada', 'Bob'])
  })
  it('joins an existing trailer block and handles name-only authors', () => {
    expect(addCoAuthor('fix: x\n\nSigned-off-by: Me <me@x.org>', { name: 'Ada' })).toBe(
      'fix: x\n\nSigned-off-by: Me <me@x.org>\nCo-authored-by: Ada',
    )
    const named = addCoAuthor('fix: x', { name: 'Ada' })
    expect(addCoAuthor(named, { name: 'ada' })).toBe(named)
    expect(addCoAuthor(named, { name: 'Ada', email: 'a@x.org' })).toBe(named)
    expect(coAuthorLine({ name: ' Ada ' })).toBe('Co-authored-by: Ada')
    expect(addCoAuthor('', { name: 'Ada' })).toBe('\n\nCo-authored-by: Ada')
  })
  it('lists distinct authors in order', () => {
    expect(distinctAuthors([{ author: 'Ada' }, { author: 'ada' }, { author: ' ' }, { author: 'Bob' }])).toEqual([
      { name: 'Ada' },
      { name: 'Bob' },
    ])
    expect(distinctAuthors([{ author: 'a' }, { author: 'b' }, { author: 'c' }], 2)).toHaveLength(2)
  })
})

describe('motionKeys', () => {
  it('stays the same for a commit whose hash changed, and numbers repeats', () => {
    const a = { author: 'A', date: '2026-01-01T00:00:00Z', subject: 'one' }
    const b = { author: 'A', date: '2026-01-01T00:00:00Z', subject: 'two' }
    expect(motionKeys([a, b])[1]).toBe(motionKeys([b])[0])
    const keys = motionKeys([a, a, b])
    expect(new Set(keys).size).toBe(3)
    expect(keys[0]).toBe(motionKeys([a])[0])
  })
})
