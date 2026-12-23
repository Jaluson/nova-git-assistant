import { type CSSProperties, type ReactNode, useRef, useState } from 'react'
import type { Prefs } from '@shared/ipc'
import { useTx } from '@/lib/i18n'

/** The sidebar's place in the window: its width, the divider that changes it, and folding away. */
export function SidePane({ saved, save, children }: { saved: number; save: (prefs: Partial<Prefs>) => void; children: ReactNode }) {
  const t = useTx()
  const [left, drag] = useState<number>()
  const sidebarDragOrigin = useRef(0)
  const width = left ?? saved
  // Last open width: the sidebar body keeps this size while the nav collapses, so text does not reflow.
  const openWidth = useRef(width || 240)
  if (width > 0) openWidth.current = width
  return (
    <>
      <nav
        className="nav"
        style={{ width }}
        data-collapsed={width === 0 || undefined}
        data-dragging={left !== undefined || undefined}
        inert={width === 0 ? true : undefined}
      >
        <div className="nav-body" style={{ '--open-w': openWidth.current + 'px' } as CSSProperties}>
          {children}
        </div>
      </nav>
      {width > 0 && (
        <div
          className="divider"
          tabIndex={0}
          role="separator"
          aria-label={t('调整侧栏')}
          aria-orientation="vertical"
          onKeyDown={(e) => {
            if (['ArrowLeft', 'ArrowRight'].includes(e.key))
              save({ left: Math.max(180, Math.min(500, width + (e.key === 'ArrowLeft' ? -10 : 10))) })
          }}
          onPointerDown={(e) => {
            const nav = e.currentTarget.previousElementSibling!
            sidebarDragOrigin.current = e.clientX - nav.getBoundingClientRect().width
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              drag(Math.max(180, Math.min(500, Math.round(e.clientX - sidebarDragOrigin.current))))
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
