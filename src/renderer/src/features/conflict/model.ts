import type { ConflictSegment } from '@shared/ipc'

// How the conflicts of one file are settled. Pure functions; the view keeps the state.
export type Side = 'ours' | 'theirs'
type Block = Extract<ConflictSegment, { kind: 'conflict' }>
/** One settled conflict: the versions taken, in order, or a text written by hand (then none is taken). */
export type Choice = { take: Side[]; text?: string; ai?: boolean }
export type Draft = {
  /** One entry per conflict, in file order. */
  choices: (Choice | undefined)[]
  /** The whole file as edited by hand; replaces the choices. */
  whole?: string
}

export const blocksOf = (segments: ConflictSegment[]) => segments.filter((s): s is Block => s.kind === 'conflict')
export const emptyDraft = (segments: ConflictSegment[]): Draft => ({ choices: blocksOf(segments).map(() => undefined) })
export const isDirty = (d: Draft) => d.whole !== undefined || d.choices.some(Boolean)

/** Takes a version, or puts it back. A second version goes below the first. Drops a text written by hand. */
export function toggle(choice: Choice | undefined, side: Side): Choice | undefined {
  const take = choice?.take ?? []
  const next = take.includes(side) ? take.filter((s) => s !== side) : [...take, side]
  return next.length ? { take: next } : undefined
}
export const swap = (choice: Choice): Choice => ({ take: [...choice.take].reverse() })

/** Puts texts below each other, with a line break where one has none at its end. */
function join(parts: string[], eol: string) {
  return parts.reduce((all, part) => (all && part && !all.endsWith('\n') ? all + eol + part : all + part), '')
}
export const withEol = (text: string, eol: string) => text.replace(/\r\n|\r|\n/g, eol)

export function blockText(block: Block, choice: Choice, eol: string): string {
  return choice.text ?? join(choice.take.map((side) => block[side]), eol)
}
/** The text a conflict is edited from: what is chosen, or both versions when nothing is yet. */
export const editable = (block: Block, choice: Choice | undefined, eol: string) =>
  blockText(block, choice ?? { take: ['ours', 'theirs'] }, eol)

export const remaining = (d: Draft) => (d.whole !== undefined ? 0 : d.choices.filter((c) => !c).length)
/** The next unsettled conflict after `from`, going round; -1 when all are settled. */
export function nextOpen(d: Draft, from: number): number {
  const n = d.choices.length
  for (let i = 1; i <= n; i++) if (!d.choices[(from + i + n) % n]) return (from + i + n) % n
  return -1
}

/** The resolved file, or undefined while a conflict is unsettled. */
export function resolved(segments: ConflictSegment[], d: Draft, eol: string): string | undefined {
  if (d.whole !== undefined) return d.whole
  let n = 0
  const parts: string[] = []
  for (const s of segments) {
    if (s.kind === 'same') {
      parts.push(s.text)
      continue
    }
    const choice = d.choices[n++]
    if (!choice) return undefined
    parts.push(blockText(s, choice, eol))
  }
  return join(parts, eol)
}
/** Whether a text still holds a line Git would have written as a conflict marker. */
export const hasMarkers = (text: string) => /^(?:<{7}|>{7}) /m.test(text)

/** The lines of a text; the line break at its end does not start another one. */
export function linesOf(text: string): string[] {
  if (!text) return []
  const lines = text.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  return lines
}
