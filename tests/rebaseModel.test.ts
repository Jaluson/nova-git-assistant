import { describe, expect, test } from 'vitest'
import { rewritePlan, type RewriteAction } from '../src/shared/ipc'
import {
  ACTIONS,
  applyPlan,
  exitsOf,
  fixupInto,
  foldedInto,
  foldTarget,
  fromCommits,
  isUnchanged,
  type Model,
  moveStep,
  nudge,
  parseRangeDiff,
  presetSquash,
  setAction,
  setMessage,
  slotToIndex,
  squashTogether,
  takePreset,
  takesMessage,
  toPlan,
  validate,
  withDefaults,
} from '@/features/history/rebaseModel'

const h = (n: number) => n.toString(16).padStart(40, '0')
const BASE = h(0xb)
const HEAD = h(0xe)
const commits = (n: number) => Array.from({ length: n }, (_, i) => ({ hash: h(i + 1), subject: `commit ${i + 1}` }))
const model = (n: number): Model => fromCommits(BASE, HEAD, commits(n))
const actions = (m: Model) => m.steps.map((s) => s.action)
const withActions = (list: RewriteAction[]): Model =>
  list.reduce((m, a, i) => setAction(m, i, a), model(list.length))

describe('plan from commits', () => {
  test('starts as picks in the given order', () => {
    const m = model(4)
    expect(m.steps.map((s) => s.hash)).toEqual([h(1), h(2), h(3), h(4)])
    expect(actions(m)).toEqual(['pick', 'pick', 'pick', 'pick'])
    expect(m.base).toBe(BASE)
    expect(validate(m)).toEqual([])
    expect(isUnchanged(m, [h(1), h(2), h(3), h(4)])).toBe(true)
  })

  test('the untouched plan satisfies the ipc schema', () => {
    expect(rewritePlan.safeParse(toPlan(model(3))).success).toBe(true)
  })
})

describe('actions', () => {
  test('setAction changes only the one step and does not mutate', () => {
    const m = model(3)
    const next = setAction(m, 1, 'drop')
    expect(actions(next)).toEqual(['pick', 'drop', 'pick'])
    expect(actions(m)).toEqual(['pick', 'pick', 'pick'])
    expect(setAction(m, 9, 'drop')).toBe(m)
  })

  test('every valid combination of three steps passes the schema or is refused with a reason', () => {
    for (const a of ACTIONS)
      for (const b of ACTIONS)
        for (const c of ACTIONS) {
          let m = withActions([a, b, c])
          // Rewords get a message so only the structural rules are tested here.
          m = { ...m, steps: m.steps.map((s) => (s.action === 'reword' ? { ...s, message: 'new' } : s)) }
          const problems = validate(m)
          if (problems.length) {
            expect(() => toPlan(m)).toThrow()
            for (const p of problems) expect(p.reason).toMatch(/[\u4e00-\u9fff]/)
          } else {
            expect(rewritePlan.safeParse(toPlan(m)).success, [a, b, c].join()).toBe(true)
          }
        }
  })

  test('a reworded commit keeps the messages squashed into it, not the fixed up ones', () => {
    const m = withActions(['reword', 'squash', 'fixup'])
    const texts = { [h(1)]: 'one', [h(2)]: 'two', [h(3)]: 'three' }
    expect(withDefaults(m, texts).steps[0]!.message).toBe('one\n\ntwo')
  })

  test('squash and fixup fold into the nearest kept commit before them', () => {
    const m = withActions(['pick', 'drop', 'squash', 'fixup', 'reword'])
    expect(foldTarget(m, 2)).toBe(0)
    expect(foldTarget(m, 3)).toBe(0)
    expect(foldTarget(m, 0)).toBe(-1)
    expect(foldedInto(m, 0)).toEqual([2, 3])
    expect(foldedInto(m, 4)).toEqual([])
  })
})

describe('validation', () => {
  test('the first kept commit cannot be squash or fixup', () => {
    for (const a of ['squash', 'fixup'] as const) {
      const m = withActions([a, 'pick'])
      expect(validate(m)).toEqual([expect.objectContaining({ index: 0, reason: expect.stringContaining('第一个保留') })])
      expect(() => toPlan(m)).toThrow(/第一个保留/)
    }
  })

  test('a squash after dropped commits at the start has nothing to fold into', () => {
    const m = withActions(['drop', 'squash', 'pick'])
    expect(validate(m).map((p) => p.index)).toEqual([1])
  })

  test('squash after a drop still folds into the commit before the drop', () => {
    expect(validate(withActions(['pick', 'drop', 'squash']))).toEqual([])
  })

  test('squash after fixup chains onto the same target', () => {
    expect(validate(withActions(['pick', 'fixup', 'squash', 'fixup']))).toEqual([])
  })

  test('reword needs a message', () => {
    let m = withActions(['pick', 'reword'])
    expect(validate(m)).toEqual([expect.objectContaining({ index: 1 })])
    m = setMessage(m, 1, '   ')
    expect(validate(m)).toHaveLength(1)
    m = setMessage(m, 1, ' better subject\n\nbody ')
    expect(validate(m)).toEqual([])
    expect(toPlan(m).steps[1]).toEqual({ hash: h(2), action: 'reword', message: 'better subject\n\nbody' })
  })

  test('dropping some or every commit is fine: the branch then ends at the base', () => {
    expect(validate(withActions(['drop', 'drop']))).toEqual([])
    expect(validate(withActions(['drop', 'pick']))).toEqual([])
  })

  test('an empty plan and one over 300 steps are refused', () => {
    expect(validate(model(0)).length).toBeGreaterThan(0)
    expect(validate(model(301)).some((p) => p.index === -1 && p.reason.includes('300'))).toBe(true)
    expect(validate(model(300))).toEqual([])
  })
})

describe('moving', () => {
  test('moveStep and nudge reorder and clamp', () => {
    const m = model(4)
    expect(moveStep(m, 0, 2).steps.map((s) => s.hash)).toEqual([h(2), h(3), h(1), h(4)])
    expect(moveStep(m, 3, 0).steps.map((s) => s.hash)).toEqual([h(4), h(1), h(2), h(3)])
    expect(nudge(m, 1, -1).steps.map((s) => s.hash)).toEqual([h(2), h(1), h(3), h(4)])
    expect(nudge(m, 0, -1)).toBe(m)
    expect(nudge(m, 3, 1)).toBe(m)
    expect(nudge(m, 3, -1).steps.map((s) => s.hash)).toEqual([h(1), h(2), h(4), h(3)])
  })

  test('a reordered plan is changed and still valid', () => {
    const m = nudge(model(3), 2, -1)
    expect(isUnchanged(m, [h(1), h(2), h(3)])).toBe(false)
    expect(toPlan(m).steps.map((s) => s.hash)).toEqual([h(1), h(3), h(2)])
  })

  test('slotToIndex maps an insertion slot to the final index', () => {
    expect(slotToIndex(1, 0)).toBe(0)
    expect(slotToIndex(1, 1)).toBe(1)
    expect(slotToIndex(1, 2)).toBe(1)
    expect(slotToIndex(1, 4)).toBe(3)
    expect(slotToIndex(3, 0)).toBe(0)
  })

  test('a squash that is moved to the front becomes invalid', () => {
    const m = moveStep(withActions(['pick', 'squash']), 1, 0)
    expect(validate(m)).toEqual([expect.objectContaining({ index: 0 })])
  })
})

describe('fixup and squash together', () => {
  test('fixupInto moves the commit right behind its target', () => {
    const m = fixupInto(model(4), h(4), h(1))
    expect(m.steps.map((s) => [s.hash, s.action])).toEqual([
      [h(1), 'pick'],
      [h(4), 'fixup'],
      [h(2), 'pick'],
      [h(3), 'pick'],
    ])
    expect(validate(m)).toEqual([])
  })

  test('fixupInto a later commit keeps the dragged commit after it', () => {
    const m = fixupInto(model(3), h(1), h(2))
    expect(m.steps.map((s) => [s.hash, s.action])).toEqual([
      [h(2), 'pick'],
      [h(1), 'fixup'],
      [h(3), 'pick'],
    ])
  })

  test('fixupInto itself or an unknown commit changes nothing', () => {
    const m = model(2)
    expect(fixupInto(m, h(1), h(1))).toBe(m)
    expect(fixupInto(m, h(9), h(1))).toBe(m)
  })

  test('squashTogether gathers picked commits behind the oldest one', () => {
    const m = squashTogether(model(5), [h(5), h(1), h(3)])
    expect(m.steps.map((s) => [s.hash, s.action])).toEqual([
      [h(1), 'pick'],
      [h(3), 'squash'],
      [h(5), 'squash'],
      [h(2), 'pick'],
      [h(4), 'pick'],
    ])
    expect(validate(m)).toEqual([])
  })

  test('squashTogether needs two commits of the range', () => {
    const m = model(3)
    expect(squashTogether(m, [h(2)])).toBe(m)
    expect(squashTogether(m, [h(2), h(9)])).toBe(m)
  })
})

describe('the plan sent to the main process', () => {
  test('squash steps carry the message of the commit they fold into', () => {
    let m = withActions(['pick', 'squash', 'fixup', 'squash'])
    m = setMessage(m, 0, ' combined ')
    expect(takesMessage(m, 0)).toBe(true)
    const plan = toPlan(m)
    expect(plan.steps.map((s) => s.message)).toEqual([undefined, 'combined', undefined, 'combined'])
    expect(rewritePlan.safeParse(plan).success).toBe(true)
  })

  test('a fixup-only run takes no message and sends none', () => {
    let m = withActions(['pick', 'fixup'])
    m = setMessage(m, 0, 'ignored')
    expect(takesMessage(m, 0)).toBe(false)
    expect(toPlan(m).steps.every((s) => s.message === undefined)).toBe(true)
  })

  test('a reword that also takes squashes keeps its message on the reword step', () => {
    let m = withActions(['reword', 'squash'])
    m = setMessage(m, 0, 'final')
    expect(toPlan(m).steps).toEqual([
      { hash: h(1), action: 'reword', message: 'final' },
      { hash: h(2), action: 'squash', message: 'final' },
    ])
  })

  test('a mixed plan matches the ipc schema', () => {
    let m = withActions(['reword', 'pick', 'squash', 'drop', 'fixup', 'pick'])
    m = setMessage(m, 0, 'reworded')
    m = nudge(m, 5, -1)
    const plan = toPlan(m)
    expect(rewritePlan.parse(plan)).toEqual(plan)
    expect(plan.base).toBe(BASE)
    expect(plan.head).toBe(HEAD)
    expect(plan.steps).toHaveLength(6)
  })

  test('the plan lists every commit exactly once', () => {
    const plan = toPlan(squashTogether(nudge(model(6), 4, -3), [h(2), h(6)]))
    expect(new Set(plan.steps.map((s) => s.hash)).size).toBe(6)
  })
})

describe('range-diff text', () => {
  const text = [
    '1:  1111111 = 1:  aaaaaaa first',
    '2:  2222222 ! 2:  bbbbbbb second changed',
    '    @@ Metadata',
    '    ## Commit message ##',
    '    -second',
    '    +second changed',
    '3:  3333333 < -:  ------- dropped one',
    '-:  ------- > 3:  ccccccc added one',
    '',
  ].join('\n')

  test('pairs, marks and bodies', () => {
    const pairs = parseRangeDiff(text)
    expect(pairs.map((p) => p.mark)).toEqual(['=', '!', '<', '>'])
    expect(pairs[1]).toMatchObject({
      left: { n: 2, hash: '2222222' },
      right: { n: 2, hash: 'bbbbbbb' },
      subject: 'second changed',
    })
    expect(pairs[1]!.body).toEqual(['@@ Metadata', '## Commit message ##', '-second', '+second changed'])
    expect(pairs[2]).toMatchObject({ left: { n: 3 }, right: undefined })
    expect(pairs[3]).toMatchObject({ left: undefined, right: { n: 3, hash: 'ccccccc' } })
    expect(pairs[0]!.body).toEqual([])
  })

  test('empty and CRLF text', () => {
    expect(parseRangeDiff('')).toEqual([])
    expect(parseRangeDiff(text.replace(/\n/g, '\r\n'))).toHaveLength(4)
  })
})

describe('preset hand-off', () => {
  test('is read once', () => {
    presetSquash(h(1), [h(1), h(2)])
    expect(takePreset(h(1))).toEqual([h(1), h(2)])
    expect(takePreset(h(1))).toBeUndefined()
  })
})

describe('rows that leave', () => {
  test('dropped commits leave alone; squashed and folded ones join their target', () => {
    expect(exitsOf(withActions(['pick', 'drop', 'pick']))).toEqual([{ hash: h(2) }])
    expect(exitsOf(withActions(['pick', 'squash', 'fixup']))).toEqual([
      { hash: h(2), into: h(1) },
      { hash: h(3), into: h(1) },
    ])
    expect(exitsOf(model(3))).toEqual([])
  })
})

test('a suggested plan is taken over only when it names the same commits', () => {
  const model = fromCommits(BASE, HEAD, commits(3))
  const plan = [
    { hash: h(2), action: 'reword' as const, message: 'new' },
    { hash: h(1), action: 'fixup' as const },
    { hash: h(3), action: 'pick' as const },
  ]
  const steps = applyPlan(model, plan).steps
  expect(steps.map((s) => [s.hash, s.action, s.message, s.subject])).toEqual([
    [h(2), 'reword', 'new', 'commit 2'],
    [h(1), 'fixup', undefined, 'commit 1'],
    [h(3), 'pick', undefined, 'commit 3'],
  ])
  expect(applyPlan(model, plan.slice(1))).toBe(model)
  expect(applyPlan(model, [...plan.slice(1), plan[1]!])).toBe(model)
  expect(applyPlan(model, [...plan, { hash: h(9), action: 'pick' }])).toBe(model)
})
