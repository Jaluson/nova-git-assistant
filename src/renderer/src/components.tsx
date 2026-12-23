import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type MouseEvent,
  type KeyboardEvent,
} from 'react'
import { Check, CircleAlert, CircleCheck, ChevronDown, ChevronRight, Cloud, Tag, Trash2, X } from 'lucide-react'
import type { AskRequest, Prefs } from '../../shared/ipc'
import type { Vars } from '../../shared/i18n'
import { avatarHue, initials, splitMiddle, type Ref } from './format'
import { useFlip } from './flip'
import { exitMs } from './motion'
import { usePersisted } from './persist'
import { useOnHide } from './Stage'
import { T, useTx } from './i18n'

/** A menu label: Chinese source text, with values for its placeholders when it has any (see `lbl`). */
export type Label = string | { text: string; vars: Vars }
export const lbl = (text: string, vars: Vars): Label => ({ text, vars })
/** A label in JSX text (a `T` with its values). */
export function Lbl({ label }: { label: Label }) {
  return typeof label === 'string' ? <T>{label}</T> : <T vars={label.vars}>{label.text}</T>
}
/** The plain-string form of a label, for attributes such as title and aria-label. */
export const plainLabel = (label: Label, t: (template: string, vars?: Vars) => string): string =>
  typeof label === 'string' ? t(label) : t(label.text, label.vars)
/** A plain action, as also shown outside menus (the welcome page's buttons). */
export type PlainOption = [Label, () => void]
/**
 * Menu entry: a label with its action, or with the entries of a submenu; '-' draws a separator.
 * A 'danger' action is drawn in red, after a separator. A `muted` one is not available now: it is shown
 * dimmed and marked disabled, and choosing it explains why.
 */
export type Option = PlainOption | [Label, () => void, 'danger' | 'muted'] | [Label, Option[]] | '-'
export type Options = Option[]
/** Joins groups of entries with separators; an empty group leaves no trace. */
export function grouped(...groups: Options[]): Options {
  return groups.filter((g) => g.length).flatMap((g, i): Options => (i ? ['-', ...g] : g))
}
/** `items` behind one entry that opens them; a single one stands on its own, and none adds nothing. */
export function submenu(label: Label, items: Options): Options {
  return items.length > 1 ? [[label, items]] : items
}
/** `above`: where the menu may end instead, when there is no room for it below `y`. */
export type Popup = { x: number; y: number; above?: number; items: Options }
export function menuAt(e: MouseEvent, items: Options): Popup {
  e.preventDefault()
  const r = e.currentTarget.getBoundingClientRect()
  return e.type === 'contextmenu' && e.clientX
    ? { x: e.clientX, y: e.clientY, items }
    : { x: r.left, y: r.bottom + 4, above: r.top - 4, items }
}
/** Time the pointer may cross other entries on its way into an open submenu before that closes. */
const SUBMENU_GRACE = 180
/** Type-ahead and the first arrow key of one menu panel. */
function useMenuKeys() {
  const typed = useRef({ text: '', at: 0 })
  return (e: KeyboardEvent<HTMLElement>) => {
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button'))
    if (e.target === e.currentTarget && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      buttons[e.key === 'ArrowDown' ? 0 : buttons.length - 1]?.focus()
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
      // Letters typed in quick succession jump to the next label that starts with them.
      // Either language counts: the secondary line is matched too.
      const now = Date.now()
      const t = typed.current
      t.text = (now - t.at < 700 ? t.text : '') + e.key.toLowerCase()
      t.at = now
      const from = buttons.indexOf(document.activeElement as HTMLElement)
      const order = [...buttons.slice(from + 1), ...buttons.slice(0, from + 1)]
      const starts = (el: Element | null) => !!el?.textContent?.trim().toLowerCase().startsWith(t.text)
      const hit = order.find((b) => starts(b) || starts(b.querySelector('.bi-sub')))
      if (hit) {
        e.preventDefault()
        hit.focus()
      }
    }
  }
}
/** The entries of one menu panel. `sub` handles those that open a submenu. */
function MenuEntries({
  items,
  run,
  sub,
}: {
  items: Options
  run: (fn: () => void) => void
  sub?: {
    open?: number
    hover: (index: number) => void
    show: (index: number, focus: boolean) => void
  }
}) {
  const firstDanger = items.findIndex((item) => item !== '-' && item[2] === 'danger')
  return items.map((item, i) => {
    if (item === '-') return <hr key={i} />
    const [label, act, tone] = item
    const nested = Array.isArray(act)
    return (
      <div key={i} role="none">
        {i === firstDanger && i > 0 && items[i - 1] !== '-' && <hr />}
        <button
          role="menuitem"
          className={tone}
          aria-disabled={tone === 'muted' || undefined}
          aria-haspopup={nested ? 'menu' : undefined}
          aria-expanded={nested ? sub?.open === i : undefined}
          data-index={i}
          onPointerMove={(e) => {
            focusOnHover(e)
            sub?.hover(i)
          }}
          onClick={() => (Array.isArray(act) ? sub?.show(i, true) : run(act))}
          onKeyDown={(e) => {
            if (!nested || e.key !== 'ArrowRight') return
            e.preventDefault()
            sub?.show(i, true)
          }}
        >
          {tone === 'danger' && <Trash2 aria-hidden="true" />}
          <span>
            <Lbl label={label} />
          </span>
          {nested && <ChevronRight className="sub-arrow" aria-hidden="true" />}
        </button>
      </div>
    )
  })
}
export function Menu({ popup, close }: { popup: Popup; close: () => void }) {
  const t = useTx()
  const ref = useRef<HTMLDivElement>(null)
  const subRef = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  const exit = useRef<ReturnType<typeof setTimeout>>(undefined)
  const hovering = useRef<ReturnType<typeof setTimeout>>(undefined)
  const keys = useMenuKeys()
  const subKeys = useMenuKeys()
  // The open submenu belongs to the menu it was opened in: new entries start with none.
  const [opened, setOpened] = useState<{ popup: Popup; index: number; focus: boolean }>()
  const open = opened?.popup === popup ? opened : undefined
  const entry = open && popup.items[open.index]
  const nested = entry && entry !== '-' && Array.isArray(entry[1]) ? { label: entry[0], items: entry[1] } : undefined
  const trigger = (index: number) => ref.current!.querySelector<HTMLElement>(`[data-index="${index}"]`)
  const show = (index: number, focus: boolean) => {
    clearTimeout(hovering.current)
    setOpened({ popup, index, focus })
  }
  // Pointing at an entry opens its submenu, or closes the open one. With one already open, both wait a
  // moment, so the pointer can cut across the entries below on its way into it.
  const hover = (index: number) => {
    clearTimeout(hovering.current)
    const item = popup.items[index]!
    const has = item !== '-' && Array.isArray(item[1])
    if (open?.index === index) return
    const apply = () => setOpened(has ? { popup, index, focus: false } : undefined)
    if (open) hovering.current = setTimeout(apply, SUBMENU_GRACE)
    else if (has) apply()
  }
  useEffect(() => () => clearTimeout(hovering.current), [popup])
  // Focus inside the submenu goes back to its entry, so it is never lost with the submenu.
  const closeSub = () => {
    clearTimeout(hovering.current)
    if (!open) return
    if (subRef.current?.contains(document.activeElement)) trigger(open.index)?.focus()
    setOpened(undefined)
  }
  // Plays the exit (data-leaving), then runs `then`. The first call wins, so a click that also
  // dismisses the menu cannot close it twice.
  const leave = (then: () => void) => {
    if (leaving.current) return
    leaving.current = true
    clearTimeout(hovering.current)
    const ms = exitMs()
    if (!ms) return then()
    ref.current!.dataset.leaving = ''
    if (subRef.current) subRef.current.dataset.leaving = ''
    exit.current = setTimeout(then, ms)
  }
  const run = (fn: () => void) => {
    leave(close)
    fn()
  }
  // Placement is measured from the rendered menu, so large fonts, compact density and long
  // labels cannot push it off screen. It opens away from the nearest edge.
  useLayoutEffect(() => {
    const el = ref.current!
    // A menu opened while the previous one is still fading out reuses this element: end that exit, or its
    // pending close would dismiss the new menu and the leftover state would keep it unclickable. The focus
    // effect below only reruns when the position changes, so take the focus here for Escape and the arrows.
    if (leaving.current) {
      clearTimeout(exit.current)
      leaving.current = false
      delete el.dataset.leaving
      el.focus()
    }
    const r = el.getBoundingClientRect()
    const left = Math.max(4, Math.min(innerWidth - r.width - 4, popup.x))
    const above = (popup.above ?? 0) - r.height
    const fits = popup.y + r.height <= innerHeight - 4
    const top = !fits && above >= 4 ? above : Math.max(4, Math.min(innerHeight - r.height - 4, popup.y))
    el.style.left = left + 'px'
    el.style.top = top + 'px'
    el.style.transformOrigin = `${left < popup.x ? 'right' : 'left'} ${top < popup.y ? 'bottom' : 'top'}`
    el.style.visibility = ''
  }, [popup])
  // A submenu opens beside its entry: to the right, or to the left when there is no room.
  useLayoutEffect(() => {
    const el = subRef.current
    if (!el || !open) return
    const menu = ref.current!.getBoundingClientRect()
    const row = trigger(open.index)!.getBoundingClientRect()
    // offsetWidth and offsetHeight ignore the scale of the opening animation.
    const flip = menu.right + el.offsetWidth + 4 > innerWidth
    el.style.left = Math.max(4, flip ? menu.left - el.offsetWidth : menu.right) + 'px'
    el.style.top = Math.max(4, Math.min(innerHeight - el.offsetHeight - 4, row.top - 4)) + 'px'
    el.style.transformOrigin = flip ? 'right top' : 'left top'
    el.style.visibility = ''
    if (open.focus) el.querySelector('button')?.focus()
  }, [open])
  useEffect(() => {
    const el = ref.current!
    const prev = document.activeElement
    // Focus the menu itself: nothing is highlighted until the pointer or an arrow key picks an item.
    el.focus()
    const off = (e: Event) => {
      if (!el.contains(e.target as Node) && !subRef.current?.contains(e.target as Node)) leave(close)
    }
    document.addEventListener('pointerdown', off)
    document.addEventListener('focusin', off)
    return () => {
      document.removeEventListener('pointerdown', off)
      document.removeEventListener('focusin', off)
      if (prev instanceof HTMLElement && document.activeElement === document.body) prev.focus()
    }
    // Keyed by position: a menu whose labels fill in after opening (repo switcher) keeps its focus.
  }, [popup.x, popup.y, close])
  useOnHide(close)
  return (
    <>
      <div
        data-list
        className="popup"
        role="menu"
        ref={ref}
        style={{ left: popup.x, top: popup.y, visibility: 'hidden' }}
        tabIndex={-1}
        onScroll={closeSub}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (open) closeSub()
            else leave(close)
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || (e.key.length === 1 && e.key !== ' '))
            // The keys that move to another entry leave the submenu behind; Space and Enter act on this one.
            closeSub()
          keys(e)
        }}
      >
        <MenuEntries items={popup.items} run={run} sub={{ open: open?.index, hover, show }} />
      </div>
      {nested && (
        <div
          // A new element for each submenu, so it is measured and animated afresh.
          key={open!.index}
          data-list
          className="popup"
          role="menu"
          aria-label={plainLabel(nested.label, t)}
          ref={subRef}
          style={{ left: 0, top: 0, visibility: 'hidden' }}
          tabIndex={-1}
          onPointerEnter={() => clearTimeout(hovering.current)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'ArrowLeft') {
              e.preventDefault()
              closeSub()
            } else subKeys(e)
          }}
        >
          <MenuEntries items={nested.items} run={run} />
        </div>
      )}
    </>
  )
}
export function Group({
  name,
  children,
  extra,
  count,
  id,
  nested,
  empty = count === 0,
}: {
  name: string
  children: ReactNode
  extra?: ReactNode
  count?: number
  /** Key under which the folded state is remembered; defaults to the name. */
  id?: string
  /** A section inside a repository node of the sidebar tree: tighter, with no divider line. */
  nested?: boolean
  /** The section has nothing to show, so a nested one is left out; defaults to `count === 0`. */
  empty?: boolean
}) {
  const [open, setOpen] = usePersisted('fold:' + (id ?? name), true)
  const list = useRef<HTMLDivElement>(null)
  // Branches, tags and stashes that appear, disappear or reorder slide into place.
  useFlip(list)
  if (empty && nested) return null
  return (
    <div className={nested ? 'group-wrap sub' : 'group-wrap'}>
      <details open={open} className="group" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <ChevronDown aria-hidden="true" />
          {name}
          {count !== undefined && <span className="badge">{count}</span>}
        </summary>
        <div data-list ref={list}>
          {children}
        </div>
      </details>
      {extra && <div className="group-extra">{extra}</div>}
    </div>
  )
}
export type Field =
  | string
  | {
      label: string
      optional?: boolean
      multiline?: boolean
      hint?: string
      /** Returns an explanation while the value is not acceptable, or '' when it is. */
      validate?: (value: string) => string
    }
export type Form = {
  title: string
  /** Values for the placeholders in the title, hint, labels and button texts. */
  vars?: Vars
  fields: Field[]
  initial?: string[]
  submit: (values: string[]) => void
  hint?: string
  confirm?: string
  /** Fills field `to` from field `from` as it is typed, until `to` is edited by hand. */
  follow?: { from: number; to: number; value: (source: string) => string }
  /** A second way to go ahead, shown between Cancel and the confirm button; it checks the fields too. */
  alternative?: { label: string; submit: (values: string[]) => void }
}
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

/** On/off switch (role=switch). The state is read from the thumb position as well as the colour. */
export function Switch({
  label,
  checked,
  onChange,
  disabled,
  describedBy,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  describedBy?: string
}) {
  const t = useTx()
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-label={t(label)}
      aria-checked={checked}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  )
}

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
}: {
  label: string
  value: T
  options: readonly SelectOption<T>[]
  onChange: (value: T) => void
  onPreview?: (value: T | undefined) => void
}) {
  const id = useId()
  const t = useTx()
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const picked = useRef(false)
  const preview = useRef(onPreview)
  preview.current = onPreview
  const current = options.find((o) => o.value === value)
  useEffect(() => {
    const el = list.current!
    const onBefore = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open') return
      picked.current = false
      const r = trigger.current!.getBoundingClientRect()
      const height = Math.min(options.length * 32 + 10, innerHeight * 0.6)
      const below = r.bottom + 4 + height <= innerHeight - 8
      el.style.minWidth = r.width + 'px'
      el.style.left = Math.min(r.left, innerWidth - r.width - 8) + 'px'
      el.style.top = (below ? r.bottom + 4 : Math.max(8, r.top - 4 - height)) + 'px'
      el.dataset.side = below ? 'bottom' : 'top'
    }
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState === 'open') {
        el.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
        return
      }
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
    <div className="select">
      <button
        ref={trigger}
        type="button"
        className="select-trigger"
        popoverTarget={id}
        aria-haspopup="listbox"
        aria-label={`${t(label)}：${current ? t(current.label) : ''}`}
        data-value={value}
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
        <ChevronDown aria-hidden="true" />
      </button>
      <div
        ref={list}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={t(label)}
        className="select-list"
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
        {options.map((o) => (
          <div
            key={o.value}
            role="option"
            tabIndex={-1}
            aria-selected={o.value === value}
            onPointerMove={focusOnHover}
            onFocus={() => preview.current?.(o.value)}
            onClick={() => pick(o.value)}
          >
            <Check aria-hidden="true" />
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
      </div>
    </div>
  )
}

/** Lets content inside a dialog close it with the exit animation: leave(() => ...). */
export const Leave = createContext<(then: () => void) => void>((then) => then())
export function Dialog({
  title,
  vars,
  close,
  children,
  backdropClose,
}: {
  title: string
  vars?: Vars
  close: () => void
  children: ReactNode
  /** Closes on a click on the backdrop. Only for dialogs without unsaved input. */
  backdropClose?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const leaving = useRef(false)
  const t = useTx()
  // Where the pointer went down: a drag that starts inside and ends on the backdrop must not close.
  const pressedOnBackdrop = useRef(false)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    // Elements with tabindex -1 (such as hidden pointer overlays) are not the dialog's first focus.
    el.querySelector<HTMLElement>('[data-autofocus], input:not([tabindex="-1"]), textarea, select, .primary')?.focus()
    return () => el.close()
  }, [])
  const leave = (then: () => void) => {
    const ms = exitMs()
    if (leaving.current) return
    if (!ms) return then()
    leaving.current = true
    ref.current!.dataset.leaving = ''
    setTimeout(then, ms)
  }
  return (
    <Leave.Provider value={leave}>
      <dialog
        aria-label={t(title, vars)}
        ref={ref}
        onCancel={(e) => {
          e.preventDefault()
          leave(close)
        }}
        onPointerDown={(e) => {
          pressedOnBackdrop.current = e.target === e.currentTarget
        }}
        onClick={(e) => {
          if (backdropClose && pressedOnBackdrop.current && e.target === e.currentTarget) leave(close)
        }}
      >
        <header className="strip">
          <strong>
            <T vars={vars}>{title}</T>
          </strong>
          <button title={t('关闭')} aria-label={t('关闭')} onClick={() => leave(close)}>
            <X />
          </button>
        </header>
        {children}
      </dialog>
    </Leave.Provider>
  )
}
export function Prompt({ form, close }: { form: Form; close: () => void }) {
  const fields = form.fields.map((f) => (typeof f === 'string' ? { label: f } : f))
  const [values, setValues] = useState(() => fields.map((_, i) => form.initial?.[i] ?? ''))
  const [touched, touch] = useState(false)
  const [edited, setEdited] = useState(false)
  const leave = useContext(Leave)
  const errors = fields.map((f, i) => {
    const v = values[i].trim()
    if (!v) return !f.optional && touched ? '请填写此项' : ''
    return f.validate?.(v) ?? ''
  })
  const bad = errors.some(Boolean) || fields.some((f, i) => !f.optional && !values[i].trim())
  return (
    <Dialog title={form.title} vars={form.vars} close={close}>
      <form
        className="pad"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          touch(true)
          if (bad) {
            e.currentTarget.querySelector<HTMLElement>('[aria-invalid=true], input:placeholder-shown')?.focus()
            return
          }
          const trimmed = values.map((v) => v.trim())
          const alternative = (e.nativeEvent as SubmitEvent).submitter?.dataset.alternative !== undefined
          leave(() => {
            close()
            if (alternative) form.alternative!.submit(trimmed)
            else form.submit(trimmed)
          })
        }}
      >
        {form.hint && (
          <p>
            <T vars={form.vars}>{form.hint}</T>
          </p>
        )}
        {fields.map((f, i) => {
          const props = {
            name: f.label,
            required: !f.optional,
            autoComplete: 'off',
            value: values[i],
            onChange: (e: { target: { value: string } }) => {
              const follow = form.follow
              if (follow && i === follow.to) setEdited(true)
              setValues((prev) =>
                prev.map((v, j) =>
                  j === i
                    ? e.target.value
                    : follow && i === follow.from && j === follow.to && !edited
                      ? follow.value(e.target.value.trim())
                      : v,
                ),
              )
            },
            maxLength: 4096,
            'aria-invalid': !!errors[i] || undefined,
            'aria-describedby': errors[i] ? 'err-' + i : undefined,
          }
          return (
            <label key={f.label}>
              <span>
                <T vars={form.vars}>{f.label}</T> {f.optional && <small><T>{'（可选）'}</T></small>}
              </span>
              {f.multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
              {errors[i] ? (
                <small id={'err-' + i} className="field-error" role="alert">
                  <T>{errors[i]}</T>
                </small>
              ) : (
                f.hint && (
                  <small>
                    <T vars={form.vars}>{f.hint}</T>
                  </small>
                )
              )}
            </label>
          )
        })}
        <footer>
          <button type="button" className="secondary" onClick={() => leave(close)}>
            <T>取消</T>
          </button>
          {form.alternative && (
            <button className="secondary" data-alternative disabled={touched && bad}>
              <T vars={form.vars}>{form.alternative.label}</T>
            </button>
          )}
          <button className="primary" disabled={touched && bad}>
            <T vars={form.vars}>{form.confirm ?? '确认'}</T>
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
/**
 * The main process's question (for example, before a push or a discard), in the app's own dialog.
 * Cancel has the focus, as with the system dialog it replaces, so Enter does not go ahead by accident.
 */
export function Ask({ ask, answer }: { ask: AskRequest; answer: (ok: boolean) => void }) {
  return (
    <Dialog title="请确认" close={() => answer(false)}>
      <AskBody ask={ask} answer={answer} />
    </Dialog>
  )
}
function AskBody({ ask, answer }: { ask: AskRequest; answer: (ok: boolean) => void }) {
  const leave = useContext(Leave)
  return (
    <div className="pad ask">
      <p className={'ask-head' + (ask.danger ? ' danger' : '')}>
        <CircleAlert aria-hidden="true" />
        <span>
          <T>{ask.message}</T>
        </span>
      </p>
      {ask.detail && (
        <p className="ask-detail">
          <T>{ask.detail}</T>
        </p>
      )}
      <footer>
        <button type="button" className="secondary" data-autofocus onClick={() => leave(() => answer(false))}>
          <T>{ask.cancel}</T>
        </button>
        <button type="button" className={ask.danger ? 'danger' : 'primary'} onClick={() => leave(() => answer(true))}>
          <T>{ask.ok}</T>
        </button>
      </footer>
    </div>
  )
}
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
export function Avatar({ name, small }: { name: string; small?: boolean }) {
  return (
    <span
      className={'avatar' + (small ? ' small' : '')}
      style={{ '--hue': avatarHue(name) } as CSSProperties}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}
/** App-wide services for deep components: saved preferences and small shell actions. */
export type UiApi = {
  prefs: Prefs
  save: (prefs: Partial<Prefs>) => void
  copy: (text: string) => void
  /** Selects a working-tree file in Explorer. */
  reveal: (path: string) => void
  /** Opens a working-tree file in the external editor. */
  edit: (path: string) => void
}
export const Ui = createContext<UiApi | null>(null)

/** Text that truncates in the middle, keeping its end visible. */
export function MiddleText({ text }: { text: string }) {
  const [head, tail] = splitMiddle(text)
  return (
    <span className="mid">
      <span>{head}</span>
      {tail && <span>{tail}</span>}
    </span>
  )
}

/** Loading placeholder; becomes visible only if loading takes longer than 150ms. */
export function Skeleton({ kind = 'text', lines = 5 }: { kind?: 'text' | 'rows' | 'code'; lines?: number }) {
  const t = useTx()
  return (
    <div className={'skeleton ' + kind} role="status" aria-label={t('加载中')}>
      {Array.from({ length: lines }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  )
}

/**
 * Ref labels. "HEAD -> branch" becomes one HEAD-marked chip. With `limit`, extra refs fold
 * into a "+N" chip whose tooltip lists them.
 */
const chipRank: Record<string, number> = { head: 0, local: 1, tag: 2, remote: 3 }
export function RefChips({
  refs,
  limit,
  onTag,
}: {
  refs: Ref[]
  limit?: number
  /** Makes each tag chip a button that opens this (the tag's actions). */
  onTag?: (name: string, e: MouseEvent<HTMLElement>) => void
}) {
  const t = useTx()
  const chips: { kind: string; name: string; title: string }[] = []
  for (let i = 0; i < refs.length; i++) {
    const r = refs[i]
    if (r.kind === 'head' && refs[i + 1]?.kind === 'local') {
      const branch = refs[++i].name
      chips.push({ kind: 'head', name: branch, title: t('HEAD → {branch}（当前分支）', { branch }) })
    } else chips.push({ kind: r.kind, name: r.name, title: r.kind === 'head' ? t('HEAD（分离）') : r.name })
  }
  // Where room is short, a tag (a mark someone put there on purpose) outranks the remote copies of a branch.
  // The sort is stable, so refs of one kind keep Git's order.
  if (limit) chips.sort((a, b) => (chipRank[a.kind] ?? 4) - (chipRank[b.kind] ?? 4))
  const shown = limit && chips.length > limit + 1 ? chips.slice(0, limit) : chips
  const rest = chips.slice(shown.length)
  return (
    <>
      {shown.map((c) => {
        const chip = (
          <span key={c.kind + c.name} className="chip" data-kind={c.kind} title={c.kind === 'tag' && onTag ? undefined : c.title}>
            {c.kind === 'head' && c.name !== 'HEAD' && <b className="chip-head">HEAD</b>}
            {c.kind === 'remote' && <Cloud className="chip-icon" aria-hidden="true" />}
            {c.kind === 'tag' && <Tag className="chip-icon" aria-hidden="true" />}
            <MiddleText text={c.name} />
          </span>
        )
        return c.kind === 'tag' && onTag ? (
          <button
            key={c.kind + c.name}
            className="ws-chip-btn"
            title={t('标签 {name}：复制、推送或删除', { name: c.name })}
            aria-haspopup="menu"
            onClick={(e) => onTag(c.name, e)}
            onContextMenu={(e) => onTag(c.name, e)}
          >
            {chip}
          </button>
        ) : (
          chip
        )
      })}
      {!!rest.length && (
        <span className="chip chip-more" title={rest.map((c) => c.name).join('\n')}>
          +{rest.length}
        </span>
      )}
    </>
  )
}
