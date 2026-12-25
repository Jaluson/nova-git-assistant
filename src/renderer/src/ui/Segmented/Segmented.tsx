import { type ReactNode, useRef } from 'react'
import { T as Text, useTx } from '@/lib/i18n'
import { useSharedIndicator } from '@/motion/indicator'
import { tip } from '@/ui/Tooltip'
import './Segmented.css'

/** One segment: value, content, and an optional tooltip. */
export type Segment<T> = readonly [T, ReactNode, string?]
/**
 * Segmented control with a thumb that surfaces on the pressed option. The thumb is measured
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
  const thumb = useRef<HTMLSpanElement>(null)
  useSharedIndicator(ref, thumb, 'button[aria-pressed=true]', true)
  return (
    <div
      className="segmented"
      role="group"
      aria-label={t(label)}
      ref={ref}
      data-disabled={disabled || undefined}
    >
      <span className="segmented-thumb" ref={thumb} aria-hidden="true" />
      {options.map(([v, content, title]) => (
        <button
          key={v}
          type="button"
          {...tip(title && t(title))}
          disabled={disabled}
          aria-pressed={value === v}
          onClick={(e) => value !== v && onChange(v, e.currentTarget)}
        >
          {typeof content === 'string' ? <Text>{content}</Text> : content}
        </button>
      ))}
    </div>
  )
}
