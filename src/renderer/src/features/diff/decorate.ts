import { highlight, langOf, type State as LexState, type Token } from '@/lib/highlight'
import { better } from '@/lib/syntax'
import { changedRanges, pairLines, type Range, whitespaceOnly } from '@/lib/wordDiff'
import type { Hunk } from '@/lib/diffParse'

/** Per-line render data: syntax tokens and the ranges that changed against its partner line. */
export type Decorated = { tokens: Token[]; ranges?: Range[]; spaceOnly?: boolean }

/** Past this many diff lines, syntax colors and in-line word marks are skipped to keep the page responsive. */
export const BIG_DIFF = 4000
export const countLines = (hunks: Hunk[]) => hunks.reduce((n, h) => n + h.lines.length, 0)

/** What the full colouring is asked for: each hunk as the file read before the change and after it. */
export const sidesOf = (hunks: Hunk[]) =>
  countLines(hunks) > BIG_DIFF
    ? []
    : hunks.flatMap((h) =>
        (['add', 'del'] as const).map((without) =>
          h.lines
            .filter((l) => l.kind !== 'note' && l.kind !== without)
            .map((l) => l.text)
            .join('\n'),
        ),
      )

/** Puts the full colouring of `sidesOf` in place of the simple one. */
export function recolor(hunks: Hunk[], decorated: Decorated[][], full: Token[][][]): Decorated[][] {
  return hunks.map((hunk, h) => {
    let before = 0
    let after = 0
    return hunk.lines.map((line, i): Decorated => {
      if (line.kind === 'note') return decorated[h][i]
      // A line both sides have is read as part of the file after the change.
      const tokens = line.kind === 'del' ? full[h * 2]?.[before] : full[h * 2 + 1]?.[after]
      if (line.kind !== 'add') before++
      if (line.kind !== 'del') after++
      return { ...decorated[h][i], tokens: better(line.text, decorated[h][i].tokens, tokens) }
    })
  })
}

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
