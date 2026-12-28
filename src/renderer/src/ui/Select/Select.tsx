import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { IconCheck, IconChevronDown } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { appear } from '@/motion/presence'
import { MOTION } from '@/motion/timing'
import { FloatGlass } from '@/ui/Glass'
import { Glide } from '@/ui/Glide'
import './Select.css'

/** Moves focus to the hovered item, so pointer and keyboard share one highlight (:focus). */
export function focusOnHover(e: { currentTarget: HTMLElement }) {
  if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true })
}

export type SelectOption<T> = { value: T; label: string; tag?: string }
/**
 * Dropdown drawn in the app's style. The list is an auto popover, so it sits in the top layer
 * above dialogs, closes on outside click or Escape (without closing the dialog) and returns
 * focus to the trigger. `onPreview` gets the highlighted value while the list is open and
 * `undefined` when it closes without a pick.
 */
export function Select<T extends string | number>({
  label,
  value,
  options,
  onChange,
  onPreview,
  disabled,
  className,
  testId,
}: {
  label: string
  value: T
  options: readonly SelectOption<T>[]
  onChange: (value: T) => void
  onPreview?: (value: T | undefined) => void
  disabled?: boolean
  className?: string
  testId?: string
}) {
  const id = useId()
  const t = useTx()
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const picked = useRef(false)
  const preview = useRef(onPreview)
  preview.current = onPreview
  const current = options.find((o) => o.value === value)
  /** The choices are only there while the list is open: a long list of rows may hold one of these each. */
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const el = list.current!
    const onBefore = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open') return
      picked.current = false
      flushSync(() => setOpen(true))
      const r = trigger.current!.getBoundingClientRect()
      // Each option is 30px with the 2px list gap after all but the last, in 6px of padding.
      const height = Math.min(options.length * 32 + 10, innerHeight * 0.6)
      const below = r.bottom + 4 + height <= innerHeight - 8
      el.style.minWidth = r.width + 'px'
      el.style.left = Math.min(r.left, innerWidth - r.width - 8) + 'px'
      el.style.top = (below ? r.bottom + 4 : Math.max(8, r.top - 4 - height)) + 'px'
      el.dataset.side = below ? 'bottom' : 'top'
    }
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState === 'open') {
        appear(el, 'scale(0.96)', MOTION.base, trigger.current!.getBoundingClientRect())
        el.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
        return
      }
      setOpen(false)
      if (!picked.current) preview.current?.(undefined)
      const active = document.activeElement
      if (!active || active === document.body || el.contains(active)) trigger.current?.focus()
    }
    el.addEventListener('beforetoggle', onBefore)
    el.addEventListener('toggle', onToggle)
    return () => {
      el.removeEventListener('beforetoggle', onBefore)
      el.removeEventListener('toggle', onToggle)
    }
  }, [options.length])
  function pick(v: T) {
    picked.current = true
    list.current!.hidePopover()
    trigger.current!.focus()
    if (v !== value) onChange(v)
    else preview.current?.(undefined)
  }
  return (
    <div className={'select' + (className ? ' ' + className : '')}>
      <button
        ref={trigger}
        type="button"
        className="select-trigger"
        popoverTarget={id}
        aria-haspopup="listbox"
        aria-label={`${t(label)}：${current ? t(current.label) : ''}`}
        data-value={value}
        data-testid={testId}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            list.current!.showPopover()
            list.current!.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
          }
        }}
      >
        <span>
          <T>{current?.label ?? ''}</T>
        </span>
        {current?.tag && (
          <small>
            <T>{current.tag}</T>
          </small>
        )}
        <IconChevronDown aria-hidden="true" />
      </button>
      <div
        ref={list}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={t(label)}
        className="select-list float"
        onKeyDown={(e) => {
          const items = Array.from(list.current!.querySelectorAll<HTMLElement>('[role=option]'))
          const i = items.indexOf(document.activeElement as HTMLElement)
          const move = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key]
          if (move !== undefined) {
            e.preventDefault()
            items[(move + items.length) % items.length]?.focus()
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            ;(document.activeElement as HTMLElement).click()
          } else if (e.key === 'Tab') {
            e.preventDefault()
            list.current!.hidePopover()
          }
        }}
      >
        <FloatGlass />
        <Glide className="select-items" chosen="[role=option]:focus" role="presentation">
          {open && options.map((o) => (
            <div
              key={o.value}
              role="option"
              data-value={o.value}
              tabIndex={-1}
              aria-selected={o.value === value}
              onPointerMove={focusOnHover}
              onFocus={() => preview.current?.(o.value)}
              onClick={() => pick(o.value)}
            >
              <IconCheck aria-hidden="true" />
              <span>
                <T>{o.label}</T>
              </span>
              {o.tag && (
                <small>
                  <T>{o.tag}</T>
                </small>
              )}
            </div>
          ))}
        </Glide>
      </div>
    </div>
  )
}
