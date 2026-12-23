export type TipSide = 'top' | 'bottom'
/**
 * Gives an element a hint, shown by the one TooltipHost of the window. It describes the element; an element without
 * words of its own needs an aria-label as well (IconButton does both). Nothing for an empty text.
 */
export function tip(text: string | undefined | null | false, { shortcut, side }: { shortcut?: string; side?: TipSide } = {}) {
  return text ? { 'data-tip': text, 'data-tip-keys': shortcut, 'data-tip-side': side } : {}
}
