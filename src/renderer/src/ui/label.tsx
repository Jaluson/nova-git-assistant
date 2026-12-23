import type { Vars } from '@shared/i18n'
import { T } from '@/lib/i18n'

/** A menu label: Chinese source text, with values for its placeholders when it has any (see `lbl`). */
export type Label = string | { text: string; vars: Vars }
export const lbl = (text: string, vars: Vars): Label => ({ text, vars })
/** A label in JSX text (a `T` with its values). */
export function Lbl({ label }: { label: Label }) {
  return typeof label === 'string' ? <T>{label}</T> : <T vars={label.vars}>{label.text}</T>
}
/** The plain-string form of a label, for attributes such as title and aria-label. */
export const plainLabel = (label: Label, t: (template: string, vars?: Vars) => string): string =>
  typeof label === 'string' ? t(label) : t(label.text, label.vars)
