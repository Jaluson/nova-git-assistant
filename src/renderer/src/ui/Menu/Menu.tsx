import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, Trash2 } from 'lucide-react'
import { useTx } from '@/lib/i18n'
import { exitMs } from '@/motion/timing'
import { useOnHide } from '@/motion/Stage'
import { focusOnHover } from '@/ui/Select'
import { Lbl, plainLabel } from '@/ui/label'
import type { Options, Popup } from './options'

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
