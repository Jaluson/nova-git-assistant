import type { MouseEvent, ReactNode } from 'react'
import type { Icon } from '@/icons'
import type { Label } from '@/ui/label'

/** A plain action, as also shown outside menus (the welcome page's buttons). */
export type PlainOption = [Label, () => void]
/**
 * Menu entry: a label with its action, or with the entries of a submenu; '-' draws a separator.
 * A 'danger' action is drawn in red, after a separator. A `muted` one is not available now: it is shown
 * dimmed and marked disabled, and choosing it explains why. An `icon` is drawn before the label: in a menu where one
 * entry has one, all have.
 */
export type Option = PlainOption | [Label, () => void, ('danger' | 'muted')?, { icon?: Icon }?] | [Label, Option[]] | '-'
export type Options = Option[]
/** Joins groups of entries with separators; an empty group leaves no trace. */
export function grouped(...groups: Options[]): Options {
  return groups.filter((g) => g.length).flatMap((g, i): Options => (i ? ['-', ...g] : g))
}
/** `items` behind one entry that opens them; a single one stands on its own, and none adds nothing. */
export function submenu(label: Label, items: Options): Options {
  return items.length > 1 ? [[label, items]] : items
}
/**
 * `above`: where the menu may end instead, when there is no room for it below `y`.
 * `opener`: the button it hangs from; pressing that again puts it away.
 * `source`: what was pressed to open it; marked while it is open, so the row it acts on stands out from the others (Menu.css).
 * `className`: an extra class on the menu, for the one menu that needs its own look (Menu.css).
 * `stretch`: it opens by widening and dropping out of the control that was pressed, and draws back into it on the way out.
 * `head`: with `stretch`, the control's double, drawn at the top of the menu exactly over the control, whose own words stay
 *   hidden until the menu is gone.
 */
export type Popup = {
  x: number
  y: number
  above?: number
  opener?: Element
  source?: Element
  items: Options
  className?: string
  stretch?: boolean
  head?: ReactNode
}
export function menuAt(e: MouseEvent, items: Options): Popup {
  e.preventDefault()
  const source = e.currentTarget
  const r = source.getBoundingClientRect()
  return e.type === 'contextmenu' && e.clientX
    ? { x: e.clientX, y: e.clientY, source, items }
    : { x: r.left, y: r.bottom + 4, above: r.top - 4, opener: e.type === 'click' ? source : undefined, source, items }
}
