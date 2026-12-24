import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import type { Prefs } from '@shared/ipc'
import { useTx } from '@/lib/i18n'
import { useLastOpen } from '@/lib/useLastOpen'
import { Glass } from '@/ui/Glass'
import { foldSide } from './foldSide'

const clamp = (width: number) => Math.max(180, Math.min(500, Math.round(width)))
/** The sidebar's place in the window: its width, the gap beside it that changes it, and folding away. */
export function SidePane({ saved, save, children }: { saved: number; save: (prefs: Partial<Prefs>) => void; children: ReactNode }) {
  const t = useTx()
  const [left, drag] = useState<number>()
  const nav = useRef<HTMLElement>(null)
  const origin = useRef(0)
  const width = left ?? saved
  const open = width > 0
  // Folded away it keeps its last width, so nothing in it is laid out anew.
  const openWidth = useLastOpen(width, 240)
  const was = useRef<boolean>(undefined)
  useLayoutEffect(() => {
    const el = nav.current
    if (!el || was.current === open) return
    const stage = el.parentElement?.querySelector<HTMLElement>(':scope > .stage')
    // Leave the previous layout in place until foldSide has measured the scrolled text.
    if (was.current === undefined || !stage) el.toggleAttribute('data-collapsed', !open)
    else foldSide(el, stage, open)
    was.current = open
  }, [open])
  return (
    <>
      <nav className="nav" ref={nav} style={{ width: openWidth }} data-glass="thin" inert={!open}>
        <Glass />
        {children}
      </nav>
      {open && (
        <div
          className="divider"
          tabIndex={0}
          role="separator"
          aria-label={t('调整侧栏')}
          aria-orientation="vertical"
          aria-valuenow={width}
          aria-valuemin={180}
          aria-valuemax={500}
          onKeyDown={(e) => {
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) save({ left: clamp(width + (e.key === 'ArrowLeft' ? -10 : 10)) })
          }}
          onPointerDown={(e) => {
            origin.current = e.clientX - nav.current!.getBoundingClientRect().width
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(clamp(e.clientX - origin.current))
          }}
          onLostPointerCapture={() => {
            if (left) {
              save({ left })
              drag(undefined)
            }
          }}
        />
      )}
    </>
  )
}
