import type { MouseEvent } from 'react'
import type { Icon } from '@/icons'
import { type Growth, growthOf } from '@/ui/Grow'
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
 * `grow`: the control it is grown out of and draws back into, whose double it then has at its head (ui/Grow).
 */
export type Popup = {
  x: number
  y: number
  above?: number
  opener?: Element
  source?: Element
  items: Options
  className?: string
  grow?: Growth
}
export function menuAt(e: MouseEvent, items: Options): Popup {
  e.preventDefault()
  const source = e.currentTarget
  const r = source.getBoundingClientRect()
  return e.type === 'contextmenu' && e.clientX
    ? { x: e.clientX, y: e.clientY, source, items }
    : { x: r.left, y: r.bottom + 4, above: r.top - 4, opener: e.type === 'click' ? source : undefined, source, items }
}
/** The menu a button opens: the button grown, named `title` beside it where the button has no words of its own. */
export function menuOn(control: Element, items: Options, title?: string): Popup {
  const r = control.getBoundingClientRect()
  return { x: r.left, y: r.bottom + 4, above: r.top - 4, opener: control, source: control, items, grow: growthOf(control, title) }
}
/** As menuOn, for a press on that button; the right button opens the menu at the pointer, as anywhere. */
export function menuFrom(e: MouseEvent, items: Options, title?: string): Popup {
  if (e.type === 'contextmenu') return menuAt(e, items)
  e.preventDefault()
  return menuOn(e.currentTarget, items, title)
}
