import { useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, X } from 'lucide-react'
import type { Vars } from '@shared/i18n'
import { T, useTx } from '@/lib/i18n'
import { useFlip } from '@/motion/flip'
import { exitMs } from '@/motion/timing'

export type Notice = {
  /** Chinese source text; `{name}` placeholders are filled from `vars`. */
  message: string
  vars?: Vars
  action?: [string, () => void]
  /** Errors stay longer and are announced assertively. */
  tone?: 'error'
}
export type Toasted = Notice & { key: number }
/** At most this many toasts show; the oldest ones fade out when a newer one arrives. */
const MAX_TOASTS = 4
/** Up to four notices stacked; each pauses its timer while hovered or focused. */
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
  const [paused, pause] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const t = useTx()
  const closer = useRef(close)
  closer.current = close
  const leaving = useRef(false)
  // Plays the exit, then removes the toast. The first dismissal wins (timer, close button or action).
  const dismiss = useRef(() => {})
  dismiss.current = () => {
    if (leaving.current) return
    leaving.current = true
    const ms = exitMs()
    if (!ms) return closer.current()
    root.current!.dataset.leaving = ''
    setTimeout(() => closer.current(), ms)
  }
  // Pushed out by newer toasts: the same exit as a dismissal.
  useEffect(() => {
    if (retiring) dismiss.current()
  }, [retiring])
  useEffect(() => {
    if (paused) return
    const timer = setTimeout(() => dismiss.current(), notice.tone ? 9000 : notice.action ? 8000 : 3200)
    return () => clearTimeout(timer)
  }, [notice, paused])
  return (
    <div
      ref={root}
      className="toast"
      role={notice.tone ? 'alert' : 'status'}
      data-tone={notice.tone}
      onPointerEnter={() => pause(true)}
      onPointerLeave={() => pause(false)}
      onFocus={() => pause(true)}
      onBlur={() => pause(false)}
    >
      {notice.tone ? <CircleAlert aria-hidden="true" /> : <CircleCheck aria-hidden="true" className="check" />}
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
      <button title={t('关闭提示')} aria-label={t('关闭提示')} onClick={() => dismiss.current()}>
        <X />
      </button>
    </div>
  )
}
