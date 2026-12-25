import type { RefObject } from 'react'
import { T } from '@/lib/i18n'

/** The way out of a search or a filter that has emptied a list; the keyboard goes back to the field, where there is one. */
export function ClearButton({ label = '清空搜索', field, clear }: { label?: string; field?: RefObject<HTMLInputElement | null>; clear: () => void }) {
  return (
    <button
      type="button"
      className="secondary clear-button"
      onClick={() => {
        clear()
        field?.current?.focus()
      }}
    >
      <T>{label}</T>
    </button>
  )
}
