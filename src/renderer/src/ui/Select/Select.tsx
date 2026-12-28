import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { IconCheck, IconChevronDown } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { layoutBox } from '@/motion/morph'
import { appear, cut, disappear, stay } from '@/motion/presence'
import { MOTION } from '@/motion/timing'
import { FloatGlass } from '@/ui/Glass'
import { GrowHead, type Growth, placeSurface } from '@/ui/Grow'
import { Glide } from '@/ui/Glide'
import './Select.css'

/** Moves focus to the hovered item, so pointer and keyboard share one highlight (:focus). */
export function focusOnHover(e: { currentTarget: HTMLElement }) {
  if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true })
}

export type SelectOption<T> = { value: T; label: string; tag?: string }
/**
 * Dropdown drawn in the app's style. The list is the trigger grown (ui/Grow). It is an auto popover, so it sits in the top layer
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
  const [growth, setGrowth] = useState<Growth>()
  const grown = useRef<Growth>(undefined)
  /** The list has drawn back all the way: what held it there is still on it, and goes before it is shown again. */
  const spent = useRef(false)
  useEffect(() => {
    const el = list.current!
    const onBefore = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open') return
      picked.current = false
      if (spent.current) cut(el)
      spent.current = false
      const control = trigger.current!
      const box = layoutBox(control)
      // The head is drawn as the trigger is, however its surroundings have it.
      const look = getComputedStyle(control)
      for (const [name, value] of [
        ['--face-left', look.paddingLeft],
        ['--face-right', look.paddingRight],
        ['--face-size', look.fontSize],
        ['--face-weight', look.fontWeight],
      ])
        el.style.setProperty(name!, value!)
      el.style.minWidth = box.width + 12 + 'px'
      grown.current = { control, box, bare: false }
      flushSync(() => {
        setOpen(true)
        setGrowth(grown.current)
      })
    }
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState === 'open') {
        // Asked for again while it was still drawing back: it turns around.
        if (!('leaving' in el.dataset && stay(el))) {
          const { control, origin } = placeSurface(el, grown.current!)
          appear(el, 'scale(0.96)', MOTION.base, origin, { control })
        }
        el.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
        return
      }
      if (!picked.current) preview.current?.(undefined)
      const active = document.activeElement
      if (!active || active === document.body || el.contains(active)) trigger.current?.focus()
      // The list is this element for good, so what plays it out is not taken away with it, as a menu's is.
      void disappear(el).then(() => {
        if (el.matches(':popover-open')) return
        spent.current = true
        setOpen(false)
      })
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
        {open && growth && (
          <GrowHead growth={growth} onPress={() => list.current!.hidePopover()}>
            <span>
              <T>{current?.label ?? ''}</T>
            </span>
            {current?.tag && (
              <small>
                <T>{current.tag}</T>
              </small>
            )}
            <IconChevronDown aria-hidden="true" data-grow-arrow="" />
          </GrowHead>
        )}
        <Glide className="select-items" data-grow-body="" chosen="[role=option]:focus" role="presentation">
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
              <span>
                <T>{o.label}</T>
              </span>
              {o.tag && (
                <small>
                  <T>{o.tag}</T>
                </small>
              )}
              <IconCheck aria-hidden="true" />
            </div>
          ))}
        </Glide>
      </div>
    </div>
  )
}
