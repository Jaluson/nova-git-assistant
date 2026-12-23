import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTx } from '@/lib/i18n'

/** One segment: value, content, and an optional tooltip. */
export type Segment<T> = readonly [T, ReactNode, string?]
/**
 * Segmented control with a thumb that slides to the pressed option. The thumb is measured
 * from the pressed button, so options may have different widths and follow font-size changes.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  value: T
  options: readonly Segment<T>[]
  onChange: (value: T, button: HTMLButtonElement) => void
  disabled?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const t = useTx()
  const [thumb, setThumb] = useState<CSSProperties>()
  useLayoutEffect(() => {
    const el = ref.current!
    const place = () => {
      const on = el.querySelector<HTMLElement>('button[aria-pressed=true]')
      setThumb(on ? { width: on.offsetWidth, transform: `translateX(${on.offsetLeft}px)` } : undefined)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    return () => observer.disconnect()
  }, [value])
  // Skip the slide on first paint so the thumb does not fly in from the left edge.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <div
      className="segmented sliding"
      role="group"
      aria-label={t(label)}
      ref={ref}
      data-ready={ready || undefined}
      data-disabled={disabled || undefined}
    >
      {thumb && <span className="segmented-thumb" style={thumb} aria-hidden="true" />}
      {options.map(([v, content, title]) => (
        <button
          key={v}
          type="button"
          title={title && t(title)}
          disabled={disabled}
          aria-pressed={value === v}
          onClick={(e) => value !== v && onChange(v, e.currentTarget)}
        >
          {content}
        </button>
      ))}
    </div>
  )
}
