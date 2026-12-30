import { createContext, type ReactNode, useLayoutEffect, useRef } from 'react'
import { IconClose } from '@/icons'
import type { Vars } from '@shared/i18n'
import { T, useTx } from '@/lib/i18n'
import { usePresence } from '@/motion/presence'
import { SPRING_EASE } from '@/motion/spring'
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
  bare,
}: {
  title: string
  vars?: Vars
  close: () => void
  children: ReactNode
  /** Closes on a click on the backdrop. Only for dialogs without unsaved input. */
  backdropClose?: boolean
  /** Fills most of the window, with the page stepped well back: for looking at something large. */
  viewer?: boolean
  /** No title bar: what it holds is its own head. It keeps its name, and Esc closes it. */
  bare?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const t = useTx()
  // Where the pointer went down: a drag that starts inside and ends on the backdrop must not close.
  const pressedOnBackdrop = useRef(false)
  // Shown before it comes in: usePresence runs next, on a dialog that is on the page.
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    // With nothing to type in or to confirm, the dialog itself takes the focus: left to the browser it goes to the close
    // button, which then opens with a ring and a hint. Elements with tabindex -1 (hidden pointer overlays) are passed by.
    ;(el.querySelector<HTMLElement>('[data-autofocus], input:not([tabindex="-1"]), textarea, select, .primary') ?? el).focus()
    return () => el.close()
  }, [])
  // In the middle, where it is read, and not grown out of what was pressed: that is often a menu already gone.
  const leave = usePresence(ref, 'translateY(10px) scale(0.965)', MOTION.spring, false, undefined, SPRING_EASE)
  return (
    <Leave.Provider value={leave}>
      <dialog
        aria-label={t(title, vars)}
        ref={ref}
        className="float"
        tabIndex={-1}
        data-viewer={viewer || undefined}
        onCancel={(e) => {
          e.preventDefault()
          // A dialog opened over this one is not this one's to close.
          if (e.target !== e.currentTarget) return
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
        {!bare && (
          <header className="strip">
            <strong>
              <T vars={vars}>{title}</T>
            </strong>
            <button type="button" aria-label={t('关闭')} {...tip(t('关闭'))} onClick={() => leave(close)}>
              <IconClose />
            </button>
          </header>
        )}
        {children}
      </dialog>
    </Leave.Provider>
  )
}
