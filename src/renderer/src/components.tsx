import {
  createContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type MouseEvent,
} from 'react'
import { Check, CircleCheck, ChevronDown, X } from 'lucide-react'
import type { Prefs } from '../../shared/ipc'
import { avatarHue, initials, splitMiddle, type Ref } from './format'
import { SPRING } from './motion'

/** Menu entry: label, action, and an optional 'danger' flag (drawn in red after a separator). */
export type Option = [string, () => void] | [string, () => void, 'danger']
export type Options = Option[]
export type Popup = { x: number; y: number; items: Options }
export function menuAt(e: MouseEvent, items: Options): Popup {
  e.preventDefault()
  const r = e.currentTarget.getBoundingClientRect()
  return e.type === 'contextmenu' && e.clientX
    ? { x: e.clientX, y: e.clientY, items }
    : { x: r.left, y: r.bottom + 4, items }
}
export function Menu({ popup, close }: { popup: Popup; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current!
    const prev = document.activeElement
    // Focus the menu itself: nothing is highlighted until the pointer or an arrow key picks an item.
    el.focus()
    const off = (e: Event) => {
      if (!el.contains(e.target as Node)) close()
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
  const firstDanger = popup.items.findIndex((item) => item[2] === 'danger')
  const height = 32 * popup.items.length + (firstDanger > 0 ? 9 : 0) + 10
  return (
    <div
      data-list
      className="popup"
      role="menu"
      ref={ref}
      style={{
        left: Math.max(4, Math.min(innerWidth - 266, popup.x)),
        top: Math.max(4, Math.min(innerHeight - height - 4, popup.y)),
      }}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
        if (e.target === e.currentTarget && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault()
          const items = e.currentTarget.querySelectorAll('button')
          items[e.key === 'ArrowDown' ? 0 : items.length - 1]?.focus()
        }
      }}
    >
      {popup.items.map(([label, fn, tone], i) => (
        <div key={i} role="none">
          {i === firstDanger && i > 0 && <hr />}
          <button
            role="menuitem"
            className={tone}
            onPointerMove={focusOnHover}
            onClick={() => {
              close()
              fn()
            }}
          >
            <span>{label}</span>
          </button>
        </div>
      ))}
    </div>
  )
}
export function Group({
  name,
  children,
  extra,
  count,
}: {
  name: string
  children: ReactNode
  extra?: ReactNode
  count?: number
}) {
  return (
    <details open className="group">
      <summary>
        <ChevronDown />
        {name}
        {!!count && <span className="badge">{count}</span>}
        {extra}
      </summary>
      <div data-list>{children}</div>
    </details>
  )
}
export type Field = string | { label: string; optional?: boolean; multiline?: boolean; hint?: string }
export type Form = {
  title: string
  fields: Field[]
  initial?: string[]
  submit: (values: string[]) => void
  hint?: string
  confirm?: string
}
/** One segment: value, content, and an optional tooltip. */
export type Segment<T> = readonly [T, ReactNode, string?]
/**
 * Segmented control with a thumb that springs to the pressed option. The thumb is measured
 * from the pressed button, so options may have different widths and follow font-size changes.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly Segment<T>[]
  onChange: (value: T, button: HTMLButtonElement) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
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
      aria-label={label}
      ref={ref}
      data-ready={ready || undefined}
      style={{ '--spring': SPRING.easing, '--spring-ms': SPRING.duration + 'ms' } as CSSProperties}
    >
      {thumb && <span className="segmented-thumb" style={thumb} aria-hidden="true" />}
      {options.map(([v, content, title]) => (
        <button
          key={v}
          type="button"
          title={title}
          aria-pressed={value === v}
          onClick={(e) => value !== v && onChange(v, e.currentTarget)}
        >
          {content}
        </button>
      ))}
    </div>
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
        aria-label={`${label}：${current?.label ?? ''}`}
        data-value={value}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            list.current!.showPopover()
            list.current!.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
          }
        }}
      >
        <span>{current?.label}</span>
        {current?.tag && <small>{current.tag}</small>}
        <ChevronDown aria-hidden="true" />
      </button>
      <div
        ref={list}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={label}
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
            <span>{o.label}</span>
            {o.tag && <small>{o.tag}</small>}
          </div>
        ))}
      </div>
    </div>
  )
}

export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('input, textarea, select, .primary')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog aria-label={title} ref={ref} onCancel={close}>
      <header className="strip">
        <strong>{title}</strong>
        <button title="关闭" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function Prompt({ form, close }: { form: Form; close: () => void }) {
  const fields = form.fields.map((f) => (typeof f === 'string' ? { label: f } : f))
  return (
    <Dialog title={form.title} close={close}>
      <form
        className="pad"
        onSubmit={(e) => {
          e.preventDefault()
          const values = fields.map((f) =>
            String(new FormData(e.currentTarget).get(f.label) ?? '').trim(),
          )
          if (values.some((v, i) => !v && !fields[i].optional)) return
          close()
          form.submit(values)
        }}
      >
        {form.hint && <p>{form.hint}</p>}
        {fields.map((f, i) => {
          const props = {
            name: f.label,
            required: !f.optional,
            autoComplete: 'off',
            defaultValue: form.initial?.[i],
            maxLength: 4096,
          }
          return (
            <label key={f.label}>
              <span>
                {f.label} {f.optional && <small>（可选）</small>}
              </span>
              {f.multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
              {f.hint && <small>{f.hint}</small>}
            </label>
          )
        })}
        <footer>
          <button type="button" className="secondary" onClick={close}>
            取消
          </button>
          <button className="primary">{form.confirm ?? '确认'}</button>
        </footer>
      </form>
    </Dialog>
  )
}
export type Notice = { message: string; action?: [string, () => void] }
export function Toast({ notice, close }: { notice: Notice; close: () => void }) {
  useEffect(() => {
    const timer = setTimeout(close, notice.action ? 8000 : 3000)
    return () => clearTimeout(timer)
  }, [notice, close])
  return (
    <div className="toast" role="status">
      <CircleCheck aria-hidden="true" />
      <span>{notice.message}</span>
      {notice.action && (
        <button
          className="toast-action"
          onClick={() => {
            close()
            notice.action![1]()
          }}
        >
          {notice.action[0]}
        </button>
      )}
      <button title="关闭提示" aria-label="关闭提示" onClick={close}>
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
  return (
    <div className={'skeleton ' + kind} role="status" aria-label="加载中">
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
export function RefChips({ refs, limit }: { refs: Ref[]; limit?: number }) {
  const chips: { kind: string; name: string; title: string }[] = []
  for (let i = 0; i < refs.length; i++) {
    const r = refs[i]
    if (r.kind === 'head' && refs[i + 1]?.kind === 'local') {
      const branch = refs[++i].name
      chips.push({ kind: 'head', name: branch, title: `HEAD → ${branch}（当前分支）` })
    } else chips.push({ kind: r.kind, name: r.name, title: r.kind === 'head' ? 'HEAD（分离）' : r.name })
  }
  const shown = limit && chips.length > limit + 1 ? chips.slice(0, limit) : chips
  const rest = chips.slice(shown.length)
  return (
    <>
      {shown.map((c) => (
        <span key={c.kind + c.name} className="chip" data-kind={c.kind} title={c.title}>
          {c.kind === 'head' && c.name !== 'HEAD' && <b className="chip-head">HEAD</b>}
          <MiddleText text={c.name} />
        </span>
      ))}
      {!!rest.length && (
        <span className="chip" title={rest.map((c) => c.name).join('\n')}>
          +{rest.length}
        </span>
      )}
    </>
  )
}
