import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { IconChevronDown } from '@/icons'

type Props = {
  /** Selector of the list's container, around the button. */
  within: string
  /** Selector of one focusable element per row, inside that container. */
  row: string
  /** How many rows show before expanding. */
  at: number
  expand: () => void
  children: ReactNode
}

/** "Show all" under a list. The button goes away with the click, so the focus moves on to the first row it brought. */
export function MoreRows({ within, row, at, expand, children }: Props) {
  return (
    <button
      className="more-rows"
      onClick={(e) => {
        const list = e.currentTarget.closest(within)!
        flushSync(expand)
        list.querySelectorAll<HTMLElement>(row)[at]?.focus()
      }}
    >
      {children}
      <IconChevronDown aria-hidden="true" />
    </button>
  )
}
