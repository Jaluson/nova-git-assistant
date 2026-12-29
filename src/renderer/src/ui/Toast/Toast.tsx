import { useEffect, useRef, useState } from 'react'
import { IconAlert, IconClose, IconDone } from '@/icons'
import type { Vars } from '@shared/i18n'
import { T, useTx } from '@/lib/i18n'
import { useFlip } from '@/motion/flip'
import { tracker } from '@/motion/gesture'
import { usePresence } from '@/motion/presence'
import { catchSettling, ELASTIC_EASE, settleFrom } from '@/motion/spring'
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
  /** Called, with the card, instead of the usual way out when the time is up or newer ones push it out. */
  expire?: (card: HTMLElement) => void
}
export type Toasted = Notice & { key: number }
/** A notice swiped, or flicked, further than this (px) from its place is thrown away. */
const AWAY = 90
/** At most this many toasts show; the oldest ones fade out when a newer one arrives. */
const MAX_TOASTS = 3
/** Up to three notices stacked; each pauses its timer while hovered or focused. */
export function Toasts({ items, close, top, label = '通知' }: { items: Toasted[]; close: (key: number) => void; top?: boolean; label?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const t = useTx()
  // A toast that appears or leaves slides the others into place rather than letting them jump.
  useFlip(box)
  const overflow = Math.max(0, items.length - MAX_TOASTS)
  return (
    <div className="toasts" data-top={top || undefined} ref={box} role="region" aria-label={t(label)}>
      {items.map((n, i) => (
        <Toast key={n.key} notice={n} top={top} retiring={i < overflow} close={() => close(n.key)} />
      ))}
    </div>
  )
}
function Toast({ notice, top, retiring, close }: { notice: Notice; top?: boolean; retiring: boolean; close: () => void }) {
  // Held apart: the pointer moving away must not restart the timer of a toast the keyboard is in.
  const [hovered, hover] = useState(false)
  const [focused, focus] = useState(false)
  // A window out of sight holds the timer too: a notice that goes by unseen has done nothing.
  const [seen, setSeen] = useState(() => !document.hidden)
  useEffect(() => {
    const sync = () => setSeen(!document.hidden)
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])
  const paused = hovered || focused || !seen
  const root = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)
  const t = useTx()
  const closer = useRef(close)
  closer.current = close
  // Plays the exit, then removes the toast. The first dismissal wins (timer, close button or action).
  // A small thing that pops in: it overshoots a little, while its words only fade.
  const leave = usePresence(root, `translateY(${top ? -14 : 14}px) scale(.9,.76)`, MOTION.elastic, false, undefined, ELASTIC_EASE)
  const dismiss = useRef(() => {})
  dismiss.current = () => leave(() => closer.current())
  const expire = useRef(() => {})
  expire.current = () => (notice.expire ? notice.expire(root.current!) : dismiss.current())
  // Pushed out by newer toasts: the same exit as running out of time.
  useEffect(() => {
    if (retiring) expire.current()
  }, [retiring])
  // The time the notice has to live, and what of it is left: a pause keeps what is left, and the time goes on from there.
  const span = notice.tone ? 9000 : notice.action ? 8000 : 3200
  const left = useRef(span)
  useEffect(() => {
    left.current = span
  }, [notice, span])
  useEffect(() => {
    if (paused) return
    const started = performance.now()
    const timer = setTimeout(() => expire.current(), left.current)
    // Empties with the time left. Not drawn at all when motion is reduced.
    if (bar.current) bar.current.style.scale = ''
    const run = bar.current?.animate([{ transform: `scaleX(${left.current / span})` }, { transform: 'scaleX(0)' }], {
      duration: left.current,
      easing: 'linear',
      fill: 'forwards',
    })
    return () => {
      clearTimeout(timer)
      left.current = Math.max(0, left.current - (performance.now() - started))
      // Held, the bar goes on showing what is left.
      run?.cancel()
      if (bar.current) bar.current.style.scale = `${left.current / span} 1`
    }
  }, [notice, paused, span])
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
            expire.current()
            notice.action![1]()
          }}
        >
          <T>{notice.action[0]}</T>
        </button>
      )}
      <button type="button" aria-label={t('关闭提示')} {...tip(t('关闭提示'))} onClick={() => dismiss.current()}>
        <IconClose />
      </button>
      {!reducedMotion() && <i className="toast-timer" ref={bar} aria-hidden="true" />}
    </div>
  )
}
