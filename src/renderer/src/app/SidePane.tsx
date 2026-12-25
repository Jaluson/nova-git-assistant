import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import type { Prefs } from '@shared/ipc'
import { useTx } from '@/lib/i18n'
import { useLastOpen } from '@/lib/useLastOpen'
import { elastic, magnet, springBack, thrownShut, tracker } from '@/motion/gesture'
import { Glass } from '@/ui/Glass'
import { foldSide } from './foldSide'

const clamp = (width: number) => Math.max(180, Math.min(500, Math.round(width)))
/** The width it starts with, which draws the divider in when it comes near. */
const USUAL = 240
/** The sidebar's place in the window: its width, the gap beside it that changes it, and folding away. */
export function SidePane({ saved, save, children }: { saved: number; save: (prefs: Partial<Prefs>) => void; children: ReactNode }) {
  const t = useTx()
  const [left, drag] = useState<number>()
  const nav = useRef<HTMLElement>(null)
  const origin = useRef(0)
  /** Where the hand is, whatever width that gives, and the speed it was let go at. */
  const hand = useRef({ at: 0, speed: 0 })
  const [pointer] = useState(tracker)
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
          aria-valuenow={clamp(width)}
          aria-valuemin={180}
          aria-valuemax={500}
          onKeyDown={(e) => {
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) save({ left: clamp(width + (e.key === 'ArrowLeft' ? -10 : 10)) })
          }}
          onPointerDown={(e) => {
            origin.current = e.clientX - nav.current!.getBoundingClientRect().width
            hand.current.speed = 0
            pointer.start(e)
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            pointer.add(e)
            hand.current.at = e.clientX - origin.current
            drag(Math.round(elastic(magnet(hand.current.at, [USUAL]), 180, 500)))
          }}
          onPointerUp={(e) => {
            hand.current.speed = pointer.velocity(e.timeStamp)
          }}
          onLostPointerCapture={() => {
            if (!left) return
            const thrown = thrownShut(hand.current.speed, hand.current.at, 210)
            const rest = thrown ? 0 : clamp(left)
            if (!thrown) springBack(nav.current!, left, rest)
            save({ left: rest })
            drag(undefined)
          }}
        />
      )}
    </>
  )
}
