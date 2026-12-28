import { type ReactNode, useRef } from 'react'
import { IconChevronDown } from '@/icons'
import { T } from '@/lib/i18n'
import { usePersisted } from '@/lib/persist'
import { useFlip } from '@/motion/flip'
import './Group.css'

export function Group({
  name,
  children,
  extra,
  count,
  id,
  nested,
  scroll,
  folded,
  forceOpen,
  empty = count === 0,
}: {
  name: string
  children: ReactNode
  extra?: ReactNode
  count?: number
  /** Key under which the folded state is remembered; defaults to the name. */
  id?: string
  /** A section inside a repository node of the sidebar tree: tighter, with no divider line. */
  nested?: boolean
  /** Where the section is given a height (by a flex column around it), its rows scroll and its heading stays. */
  scroll?: boolean
  /** Starts folded, until it is unfolded by hand. */
  folded?: boolean
  /** Shown unfolded whatever was chosen, for as long as this holds (a search found something in it). */
  forceOpen?: boolean
  /** The section has nothing to show, so a nested one is left out; defaults to `count === 0`. */
  empty?: boolean
}) {
  // Sections that start folded have keys of their own: under the older ones every section was saved as open.
  const [open, setOpen] = usePersisted((folded ? 'open:' : 'fold:') + (id ?? name), !folded)
  const shown = open || !!forceOpen
  const list = useRef<HTMLDivElement>(null)
  // Branches, tags and stashes that appear, disappear or reorder slide into place.
  useFlip(list, { crumbles: true })
  if (empty && nested) return null
  return (
    <div className={nested ? 'group-wrap sub' : 'group-wrap'} data-scroll={scroll || undefined}>
      <details
        open={shown}
        className="group"
        onToggle={(e) => {
          // Also sent when it is first drawn and when a search opens it: only a choice made by hand is saved.
          if (!forceOpen && e.currentTarget.open !== shown) setOpen(e.currentTarget.open)
        }}
      >
        <summary>
          <IconChevronDown aria-hidden="true" />
          <span className="group-name">
            <T>{name}</T>
          </span>
          {count !== undefined && <span className="badge">{count}</span>}
        </summary>
        <div data-list ref={list}>
          {children}
        </div>
      </details>
      {extra && <div className="group-extra">{extra}</div>}
    </div>
  )
}
