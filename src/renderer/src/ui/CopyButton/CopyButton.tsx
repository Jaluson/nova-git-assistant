import { type ButtonHTMLAttributes, useEffect, useRef, useState } from 'react'
import { Glyph } from '@/icons'
import { tip } from '@/ui/Tooltip'

/** How long the tick stays before the button offers to copy again. */
const DONE_MS = 1400

/**
 * A button that copies: once the text is on the clipboard its icon turns into a tick for a moment. `copy` resolves to
 * false when it did not get there.
 */
export function CopyButton({
  copy,
  doneTip,
  iconLast,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  copy: () => Promise<boolean>
  /** The hint while the tick shows, in place of the usual one. */
  doneTip?: string
  /** The icon follows what the button holds. */
  iconLast?: boolean
}) {
  const [done, setDone] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      {...rest}
      {...(done && doneTip ? tip(doneTip) : undefined)}
      onClick={async () => {
        if (!(await copy())) return
        setDone(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setDone(false), DONE_MS)
      }}
    >
      {iconLast && children}
      <Glyph name={done ? 'check' : 'copy'} className={done ? 'ok' : undefined} />
      {!iconLast && children}
    </button>
  )
}
