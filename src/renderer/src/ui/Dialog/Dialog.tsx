import { createContext, type ReactNode, useLayoutEffect, useRef } from 'react'
import { IconClose } from '@/icons'
import type { Vars } from '@shared/i18n'
import { T, useTx } from '@/lib/i18n'
import { usePresence } from '@/motion/presence'
import { MOTION } from '@/motion/timing'
import { FloatGlass } from '@/ui/Glass'
import { tip } from '@/ui/Tooltip'
import './Dialog.css'

/** Lets content inside a dialog close it with the exit animation: leave(() => ...). */
export const Leave = createContext<(then: () => void) => void>((then) => then())
export function Dialog({
  title,
  vars,
  close,
  children,
  backdropClose,
  viewer,
}: {
  title: string
  vars?: Vars
  close: () => void
  children: ReactNode
  /** Closes on a click on the backdrop. Only for dialogs without unsaved input. */
  backdropClose?: boolean
  /** Fills most of the window, with the page stepped well back: for looking at something large. */
  viewer?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const t = useTx()
  // Where the pointer went down: a drag that starts inside and ends on the backdrop must not close.
  const pressedOnBackdrop = useRef(false)
  // Shown before it comes in: usePresence runs next, on a dialog that is on the page.
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    // Elements with tabindex -1 (such as hidden pointer overlays) are not the dialog's first focus.
    el.querySelector<HTMLElement>('[data-autofocus], input:not([tabindex="-1"]), textarea, select, .primary')?.focus()
    return () => el.close()
  }, [])
  const leave = usePresence(ref, 'translateY(10px) scale(0.97)', MOTION.modal)
  return (
    <Leave.Provider value={leave}>
      <dialog
        aria-label={t(title, vars)}
        ref={ref}
        className="float"
        data-viewer={viewer || undefined}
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
        <FloatGlass />
        <header className="strip">
          <strong>
            <T vars={vars}>{title}</T>
          </strong>
          <button type="button" aria-label={t('关闭')} {...tip(t('关闭'))} onClick={() => leave(close)}>
            <IconClose />
          </button>
        </header>
        {children}
      </dialog>
    </Leave.Provider>
  )
}
