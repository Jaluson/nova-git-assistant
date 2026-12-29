import { type RefObject, useRef } from 'react'
import { useTx } from '@/lib/i18n'

const MIN = 36

/**
 * The top edge of the commit form, dragged to size the message field. The form stands on the bottom of the view, so
 * its top is the edge that moves: it follows the pointer. A height of 0 leaves the field to grow with its text.
 */
export function MessageGrip({
  field,
  height,
  setHeight,
}: {
  field: RefObject<HTMLTextAreaElement | null>
  height: number
  setHeight: (height: number) => void
}) {
  const t = useTx()
  const drag = useRef({ y: 0, from: 0, max: 0 })
  /** As tall as the form can still take: past its own limit the foot would be pushed out. */
  function measure() {
    const el = field.current!
    const form = el.closest('form')!
    const room = form.parentElement!.clientHeight * 0.6 - form.offsetHeight
    return {
      from: el.offsetHeight,
      max: Math.max(MIN, Math.min(innerHeight * 0.4, el.offsetHeight + room)),
    }
  }
  const size = (next: number, max: number) => setHeight(Math.round(Math.max(MIN, Math.min(max, next))))
  return (
    <div
      className="ws-grip"
      role="separator"
      aria-label={t('提交信息框高度')}
      aria-orientation="horizontal"
      aria-valuenow={height || MIN}
      aria-valuemin={MIN}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        drag.current = { y: e.clientY, ...measure() }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const { y, from, max } = drag.current
        if (e.clientY !== y || height) size(from + y - e.clientY, max)
      }}
      onDoubleClick={() => setHeight(0)}
      onKeyDown={(e) => {
        if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Enter') return setHeight(0)
        const { from, max } = measure()
        size(from + (e.key === 'ArrowUp' ? 20 : -20), max)
      }}
    />
  )
}
