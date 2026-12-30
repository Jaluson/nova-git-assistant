import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HoverSurface, useReach } from '@/ui/Hover'
import { appear, disappear, stay } from '@/motion/presence'
import { MOTION } from '@/motion/timing'
import { placeAlong, placeBeside } from '@/lib/place'
import { splitPath } from '@/lib/format'
import type { TipDetail } from './tip'
import './Tooltip.css'

/** How long to rest on something before its hint shows, and how long after one hint the next shows at once. */
const REST = 400
const WARM = 250
type Tip = { id: number; el: HTMLElement; text: string; keys?: string; detail?: TipDetail }
const MARK = '[data-tip]'
/** Where a hint comes in from, by the side of the element it lies on: it grows out of the element. */
const FROM = {
  right: 'translateX(-10px) scale(0.92)',
  left: 'translateX(10px) scale(0.92)',
  bottom: 'translateY(-8px) scale(0.92)',
  top: 'translateY(8px) scale(0.92)',
}

/**
 * The one hint of the window. It watches for the pointer resting on, or the keyboard reaching, anything with `tip()`.
 * Next to one that shows, the hint of a neighbour takes its place at once.
 */
export function TooltipHost() {
  const [shown, setShown] = useState<Tip>()
  const box = useRef<HTMLDivElement>(null)
  const now = useRef<Tip>(undefined)
  now.current = shown
  const reach = useReach()
  /** Where the hint last lay: one shown right after takes its shape from there. */
  const lay = useRef<{ rect: DOMRect; at: number }>(undefined)
  useEffect(() => {
    let timer = 0
    let left = 0
    let count = 0
    /** What was pressed and not yet left: it has been acted on, so moving about on it brings no hint back. */
    let pressed: HTMLElement | null = null
    const read = (el: HTMLElement): Tip | undefined => {
      const { tip: text, tipKeys: keys, tipDetail } = el.dataset
      return text ? { id: ++count, el, text, keys, detail: tipDetail ? (JSON.parse(tipDetail) as TipDetail) : undefined } : undefined
    }
    const hide = () => {
      clearTimeout(timer)
      reach.reset()
      if (!now.current) return
      left = performance.now()
      const el = box.current
      const was = now.current
      now.current = undefined
      if (!el) return setShown(undefined)
      void disappear(el).then(() => setShown((t) => (t === was ? undefined : t)))
    }
    const show = (el: HTMLElement, wait: boolean) => {
      clearTimeout(timer)
      if (now.current?.el === el) return
      // What a menu is open about needs no hint: it would lie over the menu.
      const free = () => !el.closest('[data-menu-target]') && !el.querySelector('[data-menu-target]')
      if (!free()) return
      const warm = now.current || performance.now() - left < WARM
      const go = () => {
        const next = el.isConnected && free() ? read(el) : undefined
        now.current = next
        setShown(next)
      }
      if (warm || !wait) go()
      else timer = window.setTimeout(go, REST)
    }
    const at = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>(MARK) : null)
    /** An open hint is used like any other surface: to select its words, or to scroll over it. */
    const onHint = (e: Event) => e.target instanceof Node && !!box.current?.contains(e.target)
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.buttons || onHint(e)) return
      const el = at(e)
      if (el && el === pressed) return
      pressed = null
      if (el && el === now.current?.el) return reach.stay()
      reach.move(() => (el ? show(el, true) : hide()))
    }
    const press = (e: PointerEvent) => {
      if (onHint(e)) return
      hide()
      pressed = at(e)
    }
    // Only for the keyboard: a click also moves the focus, and needs no explanation.
    const focus = (e: FocusEvent) => {
      const el = at(e)
      if (el && el === e.target && el.matches(':focus-visible')) show(el, true)
      else hide()
    }
    const blurred = () => {
      // A press on the words of a hint takes the focus off the element, which is not leaving it.
      if (!reach.isInside()) hide()
    }
    const away = (e: Event) => {
      if (!onHint(e)) hide()
    }
    const key = (e: KeyboardEvent) => {
      // Copying what was selected in the hint.
      if (reach.isInside() && (e.ctrlKey || e.metaKey)) return
      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt') hide()
    }
    document.addEventListener('pointerover', over)
    document.documentElement.addEventListener('pointerleave', hide)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', blurred)
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('contextmenu', away, true)
    document.addEventListener('wheel', away, { passive: true, capture: true })
    document.addEventListener('keydown', key, true)
    addEventListener('blur', hide)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerover', over)
      document.documentElement.removeEventListener('pointerleave', hide)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', blurred)
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('contextmenu', away, true)
      document.removeEventListener('wheel', away, true)
      document.removeEventListener('keydown', key, true)
      removeEventListener('blur', hide)
    }
  }, [reach])
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !shown) return
    // In the top layer, over an open dialog.
    el.showPopover()
    const r = shown.el.getBoundingClientRect()
    const size = { width: el.offsetWidth, height: el.offsetHeight }
    // In a list marked `data-tip-side="right"` the hint lies beside the list, not over the rows that follow.
    const list = shown.el.closest('[data-tip-side="right"]')?.getBoundingClientRect()
    const place = (list && placeBeside(new DOMRect(list.left, r.top, list.width, r.height), size)) ?? placeAlong(r, size)
    el.style.left = Math.round(place.left) + 'px'
    el.style.top = Math.round(place.top) + 'px'
    el.style.transformOrigin = place.origin
    const was = lay.current
    const near = was && performance.now() - was.at < WARM ? was.rect : undefined
    // Measured before it starts to move.
    lay.current = { rect: el.getBoundingClientRect(), at: performance.now() }
    // Asked for again while leaving, it is the same element: its way out turns around.
    if (!stay(el)) appear(el, FROM[place.side], MOTION.fast, near)
    return () => {
      if (lay.current) lay.current.at = performance.now()
    }
  }, [shown])
  // Gone with whatever it explains.
  useEffect(() => {
    if (!shown) return
    const watch = setInterval(() => !shown.el.isConnected && setShown(undefined), 300)
    return () => clearInterval(watch)
  }, [shown])
  if (!shown) return null
  return createPortal(
    // Read out as the element's description by its owner, so not announced a second time from here.
    <HoverSurface
      reach={reach}
      shows={shown.id}
      inline
      className="ui-tip"
      ref={box}
      popover="manual"
      aria-hidden="true"
      key={shown.text + (shown.keys ?? '')}
    >
      {shown.detail ? (
        <Detailed text={shown.text} keys={shown.keys} {...shown.detail} />
      ) : (
        <>
          <span className="selectable">{shown.text}</span>
          {shown.keys && <kbd>{shown.keys}</kbd>}
        </>
      )}
    </HoverSurface>,
    document.body,
  )
}

/** A title with its shortcut, and the files it is about, one to a line: the name first, its folder after it. */
function Detailed({ text, keys, sub, files, more }: TipDetail & { text: string; keys?: string }) {
  return (
    <div className="ui-tip-detail selectable">
      <div className="ui-tip-head">
        <div>
          <strong>{text}</strong>
          {sub && <small>{sub}</small>}
        </div>
        {keys && <kbd>{keys}</kbd>}
      </div>
      {!!files?.length && (
        <ul>
          {files.map((f) => {
            const [folder, name] = splitPath(f.path)
            return (
              <li key={f.path}>
                <b className="st" data-code={f.code}>
                  {f.code}
                </b>
                <span>{name}</span>
                <small>{folder}</small>
              </li>
            )
          })}
        </ul>
      )}
      {more && (
        <p>
          {more.text}
          {more.sub && <small>{more.sub}</small>}
        </p>
      )}
    </div>
  )
}
