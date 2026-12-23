import { createContext, type ReactNode, useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import type { Vars } from '@shared/i18n'
import { T, useTx } from '@/lib/i18n'
import { exitMs } from '@/motion/timing'

/** Lets content inside a dialog close it with the exit animation: leave(() => ...). */
export const Leave = createContext<(then: () => void) => void>((then) => then())
export function Dialog({
  title,
  vars,
  close,
  children,
  backdropClose,
}: {
  title: string
  vars?: Vars
  close: () => void
  children: ReactNode
  /** Closes on a click on the backdrop. Only for dialogs without unsaved input. */
  backdropClose?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const leaving = useRef(false)
  const t = useTx()
  // Where the pointer went down: a drag that starts inside and ends on the backdrop must not close.
  const pressedOnBackdrop = useRef(false)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    // Elements with tabindex -1 (such as hidden pointer overlays) are not the dialog's first focus.
    el.querySelector<HTMLElement>('[data-autofocus], input:not([tabindex="-1"]), textarea, select, .primary')?.focus()
    return () => el.close()
  }, [])
  const leave = (then: () => void) => {
    const ms = exitMs()
    if (leaving.current) return
    if (!ms) return then()
    leaving.current = true
    ref.current!.dataset.leaving = ''
    setTimeout(then, ms)
  }
  return (
    <Leave.Provider value={leave}>
      <dialog
        aria-label={t(title, vars)}
        ref={ref}
        onCancel={(e) => {
          e.preventDefault()
          leave(close)
        }}
        onPointerDown={(e) => {
          pressedOnBackdrop.current = e.target === e.currentTarget
        }}
        onClick={(e) => {
          if (backdropClose && pressedOnBackdrop.current && e.target === e.currentTarget) leave(close)
        }}
      >
        <header className="strip">
          <strong>
            <T vars={vars}>{title}</T>
          </strong>
          <button title={t('关闭')} aria-label={t('关闭')} onClick={() => leave(close)}>
            <X />
          </button>
        </header>
        {children}
      </dialog>
    </Leave.Provider>
  )
}
