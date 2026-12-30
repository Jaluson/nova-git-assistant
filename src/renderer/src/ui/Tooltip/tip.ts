/** What a hint about several files holds under its title: they are listed, not run into the words. */
export type TipDetail = {
  /** The title in the second language, under the main one. */
  sub?: string
  /** `code` is the letter Git gives the change, as in the file lists. */
  files?: { code: string; path: string }[]
  /** What the list leaves out, in both languages. */
  more?: { text: string; sub?: string }
}

/**
 * Gives an element a hint, shown by the one TooltipHost of the window. It describes the element; an element without
 * words of its own needs an aria-label as well (IconButton does both). Nothing for an empty text.
 */
export function tip(text: string | undefined | null | false, { shortcut, detail }: { shortcut?: string; detail?: TipDetail } = {}) {
  return text ? { 'data-tip': text, 'data-tip-keys': shortcut, 'data-tip-detail': detail && JSON.stringify(detail) } : {}
}
