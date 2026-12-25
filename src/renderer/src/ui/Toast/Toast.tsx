import { useEffect, useRef, useState } from 'react'
import { IconAlert, IconClose, IconDone } from '@/icons'
import type { Vars } from '@shared/i18n'
import { T, useTx } from '@/lib/i18n'
import { useFlip } from '@/motion/flip'
import { tracker } from '@/motion/gesture'
import { usePresence } from '@/motion/presence'
import { catchSettling, settleFrom } from '@/motion/spring'
import { EASE_IN, MOTION, reducedMotion } from '@/motion/timing'
import { FloatGlass } from '@/ui/Glass'
import { tip } from '@/ui/Tooltip'
import './Toast.css'

export type Notice = {
  /** Chinese source text; `{name}` placeholders are filled from `vars`. */
  message: string
  vars?: Vars
  action?: [string, () => void]
  /** Errors stay longer and are announced assertively. */
  tone?: 'error'
}
export type Toasted = Notice & { key: number }
/** A notice swiped, or flicked, further than this (px) from its place is thrown away. */
const AWAY = 90
/** At most this many toasts show; the oldest ones fade out when a newer one arrives. */
const MAX_TOASTS = 3
/** Up to three notices stacked; each pauses its timer while hovered or focused. */
export function Toasts({ items, close }: { items: Toasted[]; close: (key: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const t = useTx()
  // A toast that appears or leaves slides the others into place rather than letting them jump.
  useFlip(box)
  const overflow = Math.max(0, items.length - MAX_TOASTS)
  return (
    <div className="toasts" ref={box} role="region" aria-label={t('通知')}>
      {items.map((n, i) => (
        <Toast key={n.key} notice={n} retiring={i < overflow} close={() => close(n.key)} />
      ))}
    </div>
  )
}
function Toast({ notice, retiring, close }: { notice: Notice; retiring: boolean; close: () => void }) {
  // Held apart: the pointer moving away must not restart the timer of a toast the keyboard is in.
  const [hovered, hover] = useState(false)
  const [focused, focus] = useState(false)
  const paused = hovered || focused
  const root = useRef<HTMLDivElement>(null)
  const t = useTx()
  const closer = useRef(close)
  closer.current = close
  // Plays the exit, then removes the toast. The first dismissal wins (timer, close button or action).
  const leave = usePresence(root, 'translateY(10px) scale(0.92)', MOTION.base, false)
  const dismiss = useRef(() => {})
  dismiss.current = () => leave(() => closer.current())
  // Pushed out by newer toasts: the same exit as a dismissal.
  useEffect(() => {
    if (retiring) dismiss.current()
  }, [retiring])
  useEffect(() => {
    if (paused) return
    const timer = setTimeout(() => dismiss.current(), notice.tone ? 9000 : notice.action ? 8000 : 3200)
    return () => clearTimeout(timer)
  }, [notice, paused])
  const swipe = useRef<{ x: number; dx: number }>(undefined)
  const [pointer] = useState(tracker)
  function release(at: number, keep: boolean) {
    const s = swipe.current
    swipe.current = undefined
    const el = root.current!
    if (!s || !s.dx) return
    const speed = keep ? pointer.velocity(at) : 0
    // Where it would coast to: a flick throws it from nearer by.
    const reach = s.dx + speed * 0.12
    if (keep && Math.abs(reach) > AWAY) {
      const gone = s.dx + Math.sign(reach) * 200
      el.style.translate = `${gone}px 0`
      if (!reducedMotion()) el.animate([{ translate: `${s.dx}px 0` }, { translate: `${gone}px 0` }], { duration: MOTION.exit, easing: EASE_IN })
      return dismiss.current()
    }
    el.style.translate = ''
    settleFrom(el, s.dx, speed)
  }
  return (
    <div
      ref={root}
      className="toast float"
      role={notice.tone ? 'alert' : 'status'}
      data-tone={notice.tone}
      onPointerEnter={() => hover(true)}
      onPointerLeave={() => hover(false)}
      onFocus={() => focus(true)}
      onBlur={(e) => e.currentTarget.contains(e.relatedTarget) || focus(false)}
      // Swiped aside to dismiss; its buttons are left to their clicks.
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest('button')) return
        const x = catchSettling(e.currentTarget)
        if (x) e.currentTarget.style.translate = `${x}px 0`
        swipe.current = { x: e.clientX - x, dx: x }
        pointer.start(e)
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const s = swipe.current
        if (!s) return
        pointer.add(e)
        const dx = e.clientX - s.x
        if (!s.dx && Math.abs(dx) < 5) return
        s.dx = dx
        e.currentTarget.style.translate = `${dx}px 0`
      }}
      onPointerUp={(e) => release(e.timeStamp, true)}
      onPointerCancel={(e) => release(e.timeStamp, false)}
    >
      <FloatGlass />
      {notice.tone ? <IconAlert aria-hidden="true" /> : <IconDone aria-hidden="true" className="check" />}
      <span>
        <T vars={notice.vars}>{notice.message}</T>
      </span>
      {notice.action && (
        <button
          className="toast-action"
          onClick={() => {
            dismiss.current()
            notice.action![1]()
          }}
        >
          <T>{notice.action[0]}</T>
        </button>
      )}
      <button type="button" aria-label={t('关闭提示')} {...tip(t('关闭提示'))} onClick={() => dismiss.current()}>
        <IconClose />
      </button>
    </div>
  )
}
