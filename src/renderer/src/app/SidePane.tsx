import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import type { Prefs } from '@shared/ipc'
import { useTx } from '@/lib/i18n'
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
  const openWidth = useRef(width || 240)
  if (open) openWidth.current = width
  const was = useRef(open)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    const stage = nav.current?.parentElement?.querySelector<HTMLElement>(':scope > .stage')
    if (nav.current && stage) foldSide(nav.current, stage, open)
  }, [open])
  return (
    <>
      <nav className="nav" ref={nav} style={{ width: openWidth.current }} data-glass="thin" data-collapsed={!open || undefined} inert={!open}>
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
