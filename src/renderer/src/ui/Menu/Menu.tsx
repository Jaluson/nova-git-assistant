import { type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconChevronRight, IconTrash } from '@/icons'
import { useTx } from '@/lib/i18n'
import { GAP } from '@/lib/place'
import { useSharedIndicator } from '@/motion/indicator'
import { appear, cut, disappear, refit, settleNow, stay } from '@/motion/presence'
import { MOTION } from '@/motion/timing'
import { useOnHide } from '@/motion/Stage'
import { FloatGlass } from '@/ui/Glass'
import { GrowHead, placeSurface } from '@/ui/Grow'
import { focusOnHover } from '@/ui/Select'
import { Lbl, plainLabel } from '@/ui/label'
import type { Options, Popup } from './options'
import './Menu.css'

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
    } else if (e.key === 'Home' || e.key === 'End') {
      // The first entry or the last, as in any list.
      e.preventDefault()
      buttons[e.key === 'Home' ? 0 : buttons.length - 1]?.focus()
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
/** One sheet of entries, with the ground that follows the focus from entry to entry. */
function Sheet({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLDivElement>(null)
  const place = useSharedIndicator(box, mark, 'button:focus')
  return (
    <>
      <FloatGlass />
      <div className="popup-items" data-grow-body role="none" ref={box} onFocus={place} onBlur={place}>
        <div className="shared-indicator" ref={mark} aria-hidden="true" />
        {children}
      </div>
    </>
  )
}
/**
 * Puts a menu that no control grows into by the point it was asked for, inside the window, and says from which corner
 * of it it comes out. A side that had to give way is anchored there, so that the menu grows away from the point.
 */
function placeAtPoint(el: HTMLElement, popup: Popup) {
  const s = el.style
  Object.assign(s, { left: '0px', top: '0px', right: 'auto', bottom: 'auto', maxWidth: '', maxHeight: '' })
  delete el.dataset.growLeft
  delete el.dataset.growUp
  s.removeProperty('--grow-x')
  s.removeProperty('--grow-y')
  const { offsetWidth: width, offsetHeight: height } = el
  const left = Math.max(4, Math.min(innerWidth - width - 4, popup.x))
  const above = (popup.above ?? 0) - height
  const fits = popup.y + height <= innerHeight - 4
  const top = !fits && above >= 4 ? above : Math.max(4, Math.min(innerHeight - height - 4, popup.y))
  const leftward = left < popup.x
  const up = top < popup.y
  Object.assign(s, {
    left: leftward ? 'auto' : left + 'px',
    right: leftward ? innerWidth - left - width + 'px' : 'auto',
    top: up ? 'auto' : top + 'px',
    bottom: up ? innerHeight - top - height + 'px' : 'auto',
    visibility: '',
  })
  el.toggleAttribute('data-grow-left', leftward)
  el.toggleAttribute('data-grow-up', up)
  return new DOMRect(leftward ? left + width : left, up ? top + height : top, 0, 0)
}
/** Where a menu starts from where nothing may grow (less motion asked for): it only fades in. */
const FROM = 'scale(0.94)'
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
    const [label, act, tone, look] = item
    const Icon = tone === 'danger' ? IconTrash : look?.icon
    const nested = Array.isArray(act)
    return (
      <div key={i} role="none" style={{ '--i': i } as CSSProperties}>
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
          {Icon && <Icon aria-hidden="true" />}
          <span>
            <Lbl label={label} />
          </span>
          {nested && <IconChevronRight className="sub-arrow" aria-hidden="true" />}
        </button>
      </div>
    )
  })
}
/**
 * The submenu of one entry, beside it: to the right, or to the left when there is no room. `shown` is set while it is
 * the open one. After that it plays its way in backwards, out of reach, and asks to be dropped; asked for again before
 * then, it turns around where it is.
 */
function Submenu({
  shown,
  label,
  menu,
  row,
  current,
  drop,
  placed,
  onPointerEnter,
  onKeyDown,
  children,
}: {
  shown?: { focus: boolean }
  label: string
  menu: RefObject<HTMLDivElement | null>
  row: () => HTMLElement
  current: RefObject<HTMLDivElement | null>
  drop: () => void
  /** Told how far the entries of the menu were scrolled when this one was put beside its row. */
  placed: (scrolled: number) => void
  onPointerEnter: () => void
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current!
    if (!shown) {
      let live = true
      void disappear(el).then(() => live && drop())
      return () => {
        live = false
      }
    }
    current.current = el
    const turned = 'leaving' in el.dataset && stay(el)
    // Placed against the menu as it will be, not as far as it has grown.
    settleNow(menu.current!)
    const beside = menu.current!.getBoundingClientRect()
    const at = row().getBoundingClientRect()
    placed(row().closest('.popup-items')!.scrollTop)
    const flip = beside.right + GAP + el.offsetWidth + 4 > innerWidth
    // To the left it is anchored by its right edge, which then stays by the menu while it grows.
    const near = flip ? Math.max(el.offsetWidth + 4, beside.left - GAP) : beside.right + GAP
    el.style.left = flip ? 'auto' : near + 'px'
    el.style.right = flip ? innerWidth - near + 'px' : 'auto'
    el.style.top = Math.max(4, Math.min(innerHeight - el.offsetHeight - 4, at.top - 4)) + 'px'
    el.toggleAttribute('data-grow-left', flip)
    el.style.visibility = ''
    if (!turned) appear(el, FROM, MOTION.base, new DOMRect(near, at.top, 0, at.height), {})
    if (shown.focus) el.querySelector('button')?.focus()
    return () => {
      current.current = null
    }
  }, [shown])
  return (
    <div
      data-list
      className="popup float"
      // On its way out it is no menu any more.
      role={shown ? 'menu' : undefined}
      aria-label={shown ? label : undefined}
      aria-hidden={!shown || undefined}
      inert={!shown}
      ref={box}
      style={{ left: 0, top: 0, visibility: 'hidden' }}
      tabIndex={-1}
      onPointerEnter={onPointerEnter}
      onKeyDown={onKeyDown}
    >
      <Sheet>{children}</Sheet>
    </div>
  )
}
export function Menu({ popup, close }: { popup: Popup; close: () => void }) {
  const t = useTx()
  const ref = useRef<HTMLDivElement>(null)
  const subRef = useRef<HTMLDivElement>(null)
  // Read when a dismissal happens: the document listeners below are bound once per position, not again on each render.
  const closer = useRef(close)
  closer.current = close
  /** The exit under way. Only its own end may close the menu: one that was turned around, or gone, closes nothing. */
  const leaving = useRef<object>(undefined)
  useEffect(() => () => void (leaving.current = undefined), [])
  const hovering = useRef<ReturnType<typeof setTimeout>>(undefined)
  const scrolled = useRef(0)
  const keys = useMenuKeys()
  const subKeys = useMenuKeys()
  // The open submenu belongs to the menu it was opened in: new entries start with none.
  const [opened, setOpened] = useState<{ popup: Popup; index: number; focus: boolean }>()
  const open = opened?.popup === popup ? opened : undefined
  const entry = open && popup.items[open.index]
  const nested = entry && entry !== '-' && Array.isArray(entry[1]) ? { label: entry[0], items: entry[1] } : undefined
  // The submenus drawn: the open one, and those still on their way out.
  const [drawn, setDrawn] = useState<({ popup: Popup; index: number } & NonNullable<typeof nested>)[]>([])
  if (open && nested && !drawn.some((sheet) => sheet.popup === popup && sheet.index === open.index))
    setDrawn([...drawn.filter((sheet) => sheet.popup === popup), { popup, index: open.index, ...nested }])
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
    const exit = (leaving.current = {})
    clearTimeout(hovering.current)
    // The mark goes as the menu does, and before the action runs: a row on its way out leaves without it. A menu that
    // draws back into its button keeps it until it is gone, so that the row stays for it to draw back into.
    if (!popup.grow) popup.source?.removeAttribute('data-menu-target')
    if (subRef.current) void disappear(subRef.current)
    void disappear(ref.current!).then(() => {
      // Used again meanwhile: the menu that opened in its place stays.
      if (leaving.current === exit) then()
    })
  }
  const run = (fn: () => void) => {
    leave(close)
    fn()
  }
  // Set on the element itself: the lists need not know which of their rows has a menu open.
  useLayoutEffect(() => {
    const { source } = popup
    source?.setAttribute('data-menu-target', '')
    return () => source?.removeAttribute('data-menu-target')
  }, [popup])
  // Placement is measured from the rendered menu, so large fonts, compact density and long
  // labels cannot push it off screen. It opens away from the nearest edge.
  const placed = useRef<Popup>(undefined)
  const source = useRef<Parameters<typeof appear>>(undefined)
  useLayoutEffect(() => {
    const el = ref.current!
    const before = placed.current
    placed.current = popup
    // One in another place comes in anew (below), and is measured without what the last one was still playing.
    if (before && (before.x !== popup.x || before.y !== popup.y)) cut(el)
    // A menu opened while the previous one is still fading out reuses this element: end that exit, or its
    // pending close would dismiss the new menu and the leftover state would keep it unclickable. The focus
    // effect below only reruns when the position changes, so take the focus here for Escape and the arrows.
    if (leaving.current) {
      leaving.current = undefined
      stay(el)
      el.focus()
    }
    // New entries may give it another size while it is still growing: it goes on towards that one.
    refit(el, () => {
      if (popup.grow) {
        const { control, origin } = placeSurface(el, popup.grow)
        source.current = [el, FROM, MOTION.base, origin, { control }]
      } else source.current = [el, FROM, MOTION.base, placeAtPoint(el, popup), {}]
    })
  }, [popup])
  // Labels may fill in after opening: only a menu in another place comes in anew.
  useLayoutEffect(() => appear(...source.current!), [popup.x, popup.y])
  useEffect(() => {
    const el = ref.current!
    const prev = document.activeElement
    // Focus the menu itself: nothing is highlighted until the pointer or an arrow key picks an item.
    el.focus()
    const { opener } = popup
    const off = (e: Event) => {
      const at = e.target as Node
      // The left button on the opener is left to its click, below.
      if (el.contains(at) || subRef.current?.contains(at) || ((e as PointerEvent).button === 0 && opener?.contains(at))) return
      leave(() => closer.current())
    }
    // Nor may that press take the focus: `focusin` would dismiss the menu and the click then open it anew.
    // It also keeps Escape and the arrows with the menu when no click follows.
    const hold = (e: MouseEvent) => {
      if (e.button === 0 && opener?.contains(e.target as Node)) e.preventDefault()
    }
    // Pressed again, the opener puts the menu away: the click ends here, before it could open the menu anew.
    // One already leaving is let through, and comes back.
    const again = (e: Event) => {
      if (leaving.current || !opener?.contains(e.target as Node)) return
      e.stopPropagation()
      leave(() => closer.current())
    }
    document.addEventListener('pointerdown', off)
    document.addEventListener('focusin', off)
    document.addEventListener('mousedown', hold)
    document.addEventListener('click', again, true)
    return () => {
      document.removeEventListener('pointerdown', off)
      document.removeEventListener('focusin', off)
      document.removeEventListener('mousedown', hold)
      document.removeEventListener('click', again, true)
      if (prev instanceof HTMLElement && document.activeElement === document.body) prev.focus()
    }
    // Keyed by position: a menu whose labels fill in after opening (repo switcher) keeps its focus.
  }, [popup.x, popup.y, popup.opener])
  useOnHide(close)
  return (
    <>
      <div
        data-list
        className={popup.className ? `popup float ${popup.className}` : 'popup float'}
        role="menu"
        ref={ref}
        style={{ left: popup.x, top: popup.y, visibility: 'hidden' }}
        tabIndex={-1}
        // A growing menu reports scrolling too, as its box changes under entries that stay put, and the last report comes
        // after the submenu has ended that growth. Only entries that did move leave the submenu behind.
        onScrollCapture={(e) => {
          if ((e.target as HTMLElement).scrollTop !== scrolled.current) closeSub()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (open) closeSub()
            else leave(close)
          } else if (
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown' ||
            e.key === 'Home' ||
            e.key === 'End' ||
            (e.key.length === 1 && e.key !== ' ')
          )
            // The keys that move to another entry leave the submenu behind; Space and Enter act on this one.
            closeSub()
          keys(e)
        }}
      >
        {popup.grow && (
          <GrowHead
            growth={popup.grow}
            onPress={() => leave(close)}
            // Pointed at like an entry, it takes the highlight from them: back to the menu itself, as when it opened.
            onPoint={() => {
              closeSub()
              if (document.activeElement !== ref.current) ref.current?.focus({ preventScroll: true })
            }}
          />
        )}
        <Sheet>
          <MenuEntries items={popup.items} run={run} sub={{ open: open?.index, hover, show }} />
        </Sheet>
      </div>
      {drawn
        .filter((sheet) => sheet.popup === popup)
        .map(({ index, label, items }) => (
          <Submenu
            key={index}
            shown={open?.index === index ? open : undefined}
            label={plainLabel(label, t)}
            menu={ref}
            row={() => trigger(index)!}
            current={subRef}
            drop={() => setDrawn((list) => list.filter((sheet) => sheet.index !== index))}
            placed={(top) => (scrolled.current = top)}
            onPointerEnter={() => clearTimeout(hovering.current)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || e.key === 'ArrowLeft') {
                e.preventDefault()
                closeSub()
              } else subKeys(e)
            }}
          >
            <MenuEntries items={items} run={run} />
          </Submenu>
        ))}
    </>
  )
}
