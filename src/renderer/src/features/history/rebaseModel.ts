// The model behind the rebase panel and the single-step rewrites: pure functions over a plan,
// so every action combination and every illegal one is covered by tests/rebaseModel.test.ts.
import type { RewriteAction, RewritePlan } from '@shared/ipc'
import { isMerge, lineage, misplaced } from '@shared/lineage'

/** One commit of the range with what is to be done to it. Steps run oldest first, like a rebase todo list. */
export type Step = {
  hash: string
  subject: string
  action: RewriteAction
  /**
   * New message of a `reword`, and of the commit a run of `squash` steps folds into (target `pick` or `reword`);
   * undefined keeps the commits' own messages (a squash then joins them).
   */
  message?: string
  /** What the commit stands on; more than one for a merge. */
  parents?: readonly string[]
}
export type Model = { base: string; head: string; steps: Step[] }
/** `index` is -1 for a problem of the plan as a whole. */
export type Problem = { index: number; reason: string }

export const ACTIONS: readonly RewriteAction[] = ['pick', 'reword', 'squash', 'fixup', 'drop']
/** The most steps a rewrite takes (see `rewritePlan`). */
export const MAX_STEPS = 300

type Commitish = { hash: string; subject: string; parents?: readonly string[] }

/** A plan that keeps everything as it is. `oldestFirst`: the commits of `base..head`. */
export function fromCommits(base: string, head: string, oldestFirst: readonly Commitish[]): Model {
  return { base, head, steps: oldestFirst.map((c) => ({ hash: c.hash, subject: c.subject, parents: c.parents, action: 'pick' as const })) }
}

const replace = (m: Model, index: number, change: Partial<Step>): Model => ({
  ...m,
  steps: m.steps.map((s, i) => (i === index ? { ...s, ...change } : s)),
})

export function setAction(m: Model, index: number, action: RewriteAction): Model {
  const step = m.steps[index]
  // A merge cannot be folded into another commit.
  if (!step || (isMerge(step) && (action === 'squash' || action === 'fixup'))) return m
  return replace(m, index, { action })
}
export function setMessage(m: Model, index: number, message: string | undefined): Model {
  return m.steps[index] ? replace(m, index, { message }) : m
}
export const indexOf = (m: Model, hash: string) => m.steps.findIndex((s) => s.hash === hash)

/** Moves the step at `from` so it ends up at index `to` (both clamped into the list). */
export function moveStep(m: Model, from: number, to: number): Model {
  const last = m.steps.length - 1
  const target = Math.max(0, Math.min(last, to))
  if (from < 0 || from > last || from === target) return m
  const steps = [...m.steps]
  const [step] = steps.splice(from, 1)
  steps.splice(target, 0, step!)
  return { ...m, steps }
}
/** Moves a step one place (-1 earlier, +1 later) or more, counting only the commits of its own line. */
export function nudge(m: Model, index: number, delta: number): Model {
  const lines = lineage(m.steps)
  const own = lines.get(m.steps[index]?.hash ?? '')
  const places = m.steps.flatMap((s, i) => (lines.get(s.hash) === own ? [i] : []))
  const from = places.indexOf(index)
  if (from < 0) return m
  return moveStep(m, index, places[Math.max(0, Math.min(places.length - 1, from + delta))]!)
}

/** The index a step ends up at when it is dropped into insertion slot `slot` (0..length, before step `slot`). */
export const slotToIndex = (from: number, slot: number) => (slot > from ? slot - 1 : slot)

/** Folds `hash` into the commit `target` as a fixup: it moves right behind it and loses its own message. */
export function fixupInto(m: Model, hash: string, target: string): Model {
  const from = indexOf(m, hash)
  const to = indexOf(m, target)
  if (from < 0 || to < 0 || from === to) return m
  const moved = moveStep(m, from, from > to ? to + 1 : to)
  return setAction(moved, indexOf(moved, hash), 'fixup')
}

/**
 * Makes one commit of the picked ones: they are gathered behind the oldest of them (order kept) and all but that
 * one are squashed into it. Commits between them keep their order and come after the gathered run.
 */
export function squashTogether(m: Model, hashes: readonly string[]): Model {
  const picked = new Set(hashes)
  const inRange = m.steps.filter((s) => picked.has(s.hash))
  if (inRange.length < 2) return m
  const first = inRange[0]!
  const rest = inRange.slice(1).map((s) => ({ ...s, action: 'squash' as const }))
  const steps: Step[] = []
  for (const s of m.steps) {
    if (s.hash === first.hash) steps.push(s, ...rest)
    else if (!picked.has(s.hash)) steps.push(s)
  }
  return { ...m, steps }
}

/**
 * `m` in the order, with the actions and messages, that `plan` gives. A plan that does not name exactly the commits of
 * `m` changes nothing: it was made for another range.
 */
export function applyPlan(m: Model, plan: readonly { hash: string; action: RewriteAction; message?: string }[]): Model {
  const own = new Map(m.steps.map((s) => [s.hash, s]))
  const steps = plan.flatMap((p) => {
    const step = own.get(p.hash)
    own.delete(p.hash)
    return step ? [{ ...step, action: p.action, message: p.message }] : []
  })
  return steps.length === m.steps.length && plan.length === steps.length ? { ...m, steps } : m
}

/** The step a `squash` or `fixup` at `index` folds into: the nearest earlier step of its line that is kept. */
export function foldTarget(m: Model, index: number): number {
  const step = m.steps[index]
  if (!step || (step.action !== 'squash' && step.action !== 'fixup')) return -1
  const lines = lineage(m.steps)
  for (let i = index - 1; i >= 0; i--) {
    const before = m.steps[i]!
    if (lines.get(before.hash) === lines.get(step.hash) && (before.action === 'pick' || before.action === 'reword')) return i
  }
  return -1
}
/** The steps folded into the step at `index` (a squash/fixup run right after it in its line, drops skipped). */
export function foldedInto(m: Model, index: number): number[] {
  const out: number[] = []
  const lines = lineage(m.steps)
  const own = lines.get(m.steps[index]?.hash ?? '')
  for (let i = index + 1; i < m.steps.length; i++) {
    const { hash, action } = m.steps[i]!
    if (lines.get(hash) !== own || action === 'drop') continue
    if (action !== 'squash' && action !== 'fixup') break
    out.push(i)
  }
  return out
}
/** The hashes of the steps squashed (not fixed up) into the step at `index`. */
export const squashedInto = (m: Model, index: number): string[] =>
  foldedInto(m, index)
    .map((i) => m.steps[i]!)
    .filter((s) => s.action === 'squash')
    .map((s) => s.hash)
/** Whether the commit made of step `index` takes a message of its own: a reword, or a target of squashes. */
export function takesMessage(m: Model, index: number): boolean {
  const s = m.steps[index]
  if (!s || (s.action !== 'pick' && s.action !== 'reword')) return false
  return s.action === 'reword' || squashedInto(m, index).length > 0
}

/** The commits that leave the list when `m` runs: dropped ones, and squashed or folded ones with the commit they join. */
export function exitsOf(m: Model): { hash: string; into?: string }[] {
  return m.steps.flatMap((s, i) =>
    s.action === 'drop'
      ? [{ hash: s.hash }]
      : s.action === 'squash' || s.action === 'fixup'
        ? [{ hash: s.hash, into: m.steps[foldTarget(m, i)]?.hash }]
        : [],
  )
}

/** What is wrong with the plan, in Chinese; empty when it can run. */
export function validate(m: Model): Problem[] {
  const out: Problem[] = []
  if (!m.steps.length) out.push({ index: -1, reason: '没有可整理的提交' })
  if (m.steps.length > MAX_STEPS) out.push({ index: -1, reason: '一次最多整理 300 个提交' })
  const firstKept = m.steps.findIndex((s) => s.action !== 'drop')
  const moved = misplaced(m.steps)
  if (moved >= 0) out.push({ index: moved, reason: '不能越过合并或分叉移动提交' })
  m.steps.forEach((s, i) => {
    if (isMerge(s) && (s.action === 'squash' || s.action === 'fixup')) out.push({ index: i, reason: '合并提交不能压缩或并入' })
    else if ((s.action === 'squash' || s.action === 'fixup') && foldTarget(m, i) < 0)
      out.push({
        index: i,
        reason: i === firstKept ? '第一个保留的提交不能是 squash 或 fixup，前面没有可并入的提交' : '前面没有可并入的提交',
      })
    if (s.action === 'reword' && !s.message?.trim()) out.push({ index: i, reason: '改说明需要填写新的说明' })
  })
  return out
}

/** The plan runs as it is: the order and every action are the original ones, so there is nothing to do. */
export function isUnchanged(m: Model, original: readonly string[]): boolean {
  return (
    m.steps.length === original.length &&
    m.steps.every((s, i) => s.hash === original[i] && s.action === 'pick')
  )
}

/** The `rewrite` command's plan. Throws when the plan is not valid, so a caller never sends one. */
export function toPlan(m: Model): RewritePlan {
  const problems = validate(m)
  if (problems.length) throw new Error(problems[0]!.reason)
  const steps = m.steps.map((s, i) => {
    const step: RewritePlan['steps'][number] = { hash: s.hash, action: s.action }
    if (s.action === 'reword') step.message = s.message!.trim()
    if (s.action === 'squash') {
      // Every squash step of a run carries the message of the commit the run folds into.
      const target = m.steps[foldTarget(m, i)]!
      if (target.message?.trim()) step.message = target.message.trim()
    }
    return step
  })
  return { base: m.base, head: m.head, steps }
}

/** The text of a squashed commit: the messages of the target and of what is folded into it, as `git rebase` joins them. */
export const joinMessages = (messages: readonly string[]) => messages.map((s) => s.trim()).join('\n\n')

/** The model with the messages that are still unset filled from the commits' own (`texts`, by hash). */
export function withDefaults(m: Model, texts: Readonly<Record<string, string>>): Model {
  let out = m
  m.steps.forEach((s, i) => {
    if (s.message !== undefined || !takesMessage(m, i)) return
    const parts = [s.hash, ...squashedInto(m, i)].map((h) => texts[h])
    if (parts.every((p) => p !== undefined)) out = setMessage(out, i, joinMessages(parts as string[]))
  })
  return out
}

// ----------------------------------------------------------------- range-diff

/** One line of `git range-diff`'s summary: how commit `left` of the old series became `right` of the new one. */
export type RangePair = {
  /** `=` same, `!` changed, `<` only in the old series (removed), `>` only in the new one (added). */
  mark: '=' | '!' | '<' | '>'
  left?: { n: number; hash: string }
  right?: { n: number; hash: string }
  subject: string
  /** The lines of the diff between the two versions (indent removed); only changed pairs have them. */
  body: string[]
}

const PAIR = /^\s*(-|\d+):\s+(-+|[0-9a-f]+)\s+([=!<>])\s+(-|\d+):\s+(-+|[0-9a-f]+)\s+(.*)$/

/** Parses `git range-diff` text. Lines that follow a pair's heading and are indented belong to its body. */
export function parseRangeDiff(text: string): RangePair[] {
  const pairs: RangePair[] = []
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = PAIR.exec(line)
    if (m) {
      const side = (n: string, hash: string) => (n === '-' ? undefined : { n: Number(n), hash })
      pairs.push({
        mark: m[3] as RangePair['mark'],
        left: side(m[1]!, m[2]!),
        right: side(m[4]!, m[5]!),
        subject: m[6]!,
        body: [],
      })
    } else if (pairs.length && /^ {4}/.test(line)) {
      pairs[pairs.length - 1]!.body.push(line.slice(4))
    }
  }
  return pairs
}

// --------------------------------------------------- hand-off of a preset plan
const presets = new Map<string, string[]>()
/** Asks the rebase panel opened next from `from` to start with `hashes` squashed into one commit. */
export const presetSquash = (from: string, hashes: readonly string[]) => void presets.set(from, [...hashes])
/** The preset for `from`, once. */
export function takePreset(from: string): string[] | undefined {
  const hashes = presets.get(from)
  presets.delete(from)
  return hashes
}
