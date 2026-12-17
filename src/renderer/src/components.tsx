import { useEffect, useRef, type ReactNode, type MouseEvent } from 'react'
import { ChevronDown, X } from 'lucide-react'
export type Options = [string, () => void][]
export type Popup = { x: number; y: number; items: Options }
export function menuAt(e: MouseEvent, items: Options): Popup {
  e.preventDefault()
  const r = e.currentTarget.getBoundingClientRect()
  return e.type === 'contextmenu' && e.clientX
    ? { x: e.clientX, y: e.clientY, items }
    : { x: r.left, y: r.bottom, items }
}
export function Menu({ popup, close }: { popup: Popup; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current!
    const prev = document.activeElement
    el.querySelector('button')?.focus()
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
  }, [popup, close])
  return (
    <div
      data-list
      className="popup"
      role="menu"
      ref={ref}
      style={{
        left: Math.max(4, Math.min(innerWidth - 202, popup.x)),
        top: Math.max(4, Math.min(innerHeight - 34 * popup.items.length - 14, popup.y)),
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      {popup.items.map(([label, fn]) => (
        <button
          role="menuitem"
          key={label}
          onClick={() => {
            close()
            fn()
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
export function Group({ name, children, extra }: { name: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <details open className="group">
      <summary>
        <ChevronDown />
        {name}
        {extra}
      </summary>
      <div data-list>{children}</div>
    </details>
  )
}
export type Form = {
  title: string
  fields: string[]
  initial?: string[]
  submit: (values: string[]) => void
  hint?: string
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
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog aria-label={title} ref={ref} onCancel={close}>
      <header className="strip">
        <strong>{title}</strong>
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function Prompt({ form, close }: { form: Form; close: () => void }) {
  return (
    <Dialog title={form.title} close={close}>
      <form
        className="pad"
        onSubmit={(e) => {
          e.preventDefault()
          const fields = Array.from(new FormData(e.currentTarget).values(), (v) => String(v).trim())
          if (fields.some((x) => !x)) return
          close()
          form.submit(fields)
        }}
      >
        {form.hint && <p>{form.hint}</p>}
        {form.fields.map((label, i) => (
          <label key={label}>
            {label}
            <input required name={label} autoComplete="off" defaultValue={form.initial?.[i]} />
          </label>
        ))}
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary">确认</button>
        </footer>
      </form>
    </Dialog>
  )
}
