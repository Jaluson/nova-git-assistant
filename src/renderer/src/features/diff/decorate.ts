import { highlight, langOf, type State as LexState, type Token } from '@/lib/highlight'
import { changedRanges, pairLines, type Range, whitespaceOnly } from '@/lib/wordDiff'
import type { Hunk } from '@/lib/diffParse'

/** Per-line render data: syntax tokens and the ranges that changed against its partner line. */
export type Decorated = { tokens: Token[]; ranges?: Range[]; spaceOnly?: boolean }

/** Past this many diff lines, syntax colors and in-line word marks are skipped to keep the page responsive. */
export const BIG_DIFF = 4000
export const countLines = (hunks: Hunk[]) => hunks.reduce((n, h) => n + h.lines.length, 0)

export function decorate(hunks: Hunk[], path: string): Decorated[][] {
  if (countLines(hunks) > BIG_DIFF) return hunks.map((h) => h.lines.map((l) => ({ tokens: [{ text: l.text }] })))
  const lang = langOf(path)
  return hunks.map((hunk) => {
    let before: LexState = ''
    let after: LexState = ''
    const partners = pairLines(hunk.lines)
    return hunk.lines.map((line, i): Decorated => {
      if (line.kind === 'note') return { tokens: [{ text: line.text }] }
      const lexed = highlight(line.text, lang, line.kind === 'del' ? before : after)
      if (line.kind !== 'add') before = lexed.state
      if (line.kind !== 'del') after = lexed.state
      const partner = partners.get(i)
      if (partner === undefined) return { tokens: lexed.tokens }
      const other = hunk.lines[partner].text
      const [a, b] = line.kind === 'del' ? [line.text, other] : [other, line.text]
      const ranges = changedRanges(a, b)
      return {
        tokens: lexed.tokens,
        ranges: ranges?.[line.kind === 'del' ? 0 : 1],
        spaceOnly: whitespaceOnly(a, b),
      }
    })
  })
}
