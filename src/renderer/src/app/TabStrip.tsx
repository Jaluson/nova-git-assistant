import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { IconChevronDown, IconClose, IconWarn } from '@/icons'
import type { Repo } from '@shared/ipc'
import { useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import { forgetPlaces, useFlip } from '@/motion/flip'
import { useSharedIndicator } from '@/motion/indicator'
import { slideFrom } from '@/motion/spring'
import { IconButton } from '@/ui/Button'
import { tip } from '@/ui/Tooltip'
import { duplicateNames, parentFolder } from '@/git/repoList'

/** What a tab says about its repository beside the name. */
export type TabMark = { dirty?: boolean; ahead?: number; busy?: string; missing?: boolean }
type Props = {
  tabs: readonly Repo[]
  active: string
  marks: Record<string, TabMark>
  select: (id: string) => void
  close: (id: string) => void
  move: (id: string, to: number) => void
  /** Opens the menu of a tab at a point. */
  context: (e: React.MouseEvent, repo: Repo) => void
  /** Lists every tab, once they no longer all fit. */
  all: (e: React.MouseEvent) => void
}
/** Further than this the pointer drags a tab instead of pressing it. */
const SLOP = 5
type Drag = { id: string; from: number; to: number; x: number; dx: number; boxes: { left: number; width: number }[]; moving: boolean }

/** The open repositories. Tabs are pressed, closed (also with the middle button) and dragged into another order. */
export function TabStrip({ tabs, active, marks, select, close, move, context, all }: Props) {
  const t = useTx()
  const strip = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  // The order just made by dragging, until the saved one arrives.
  const [dropped, setDropped] = useState<{ of: readonly Repo[]; ids: string[] }>()
  const [crowded, setCrowded] = useState(false)
  const shown = dropped?.of === tabs ? dropped.ids.flatMap((id) => tabs.find((r) => r.id === id) ?? []) : tabs
  const twice = duplicateNames([...tabs])
  useSharedIndicator(strip, pill, '.tab[data-open]', true)
  // A tab that opens grows in, one that closes shrinks away, and the rest close up.
  useFlip(strip)
  const buttons = () => [...strip.current!.querySelectorAll<HTMLElement>('.tab:not([data-ghost])')]

  useEffect(() => {
    const el = strip.current!
    const look = () => setCrowded(el.scrollWidth > el.clientWidth + 1)
    look()
    const observer = new ResizeObserver(look)
    observer.observe(el)
    return () => observer.disconnect()
  }, [tabs.length])
  useLayoutEffect(() => {
    strip.current?.querySelector('.tab[data-open]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, tabs.length])

  const drag = useRef<Drag>(undefined)
  const wasDragged = useRef(false)
  function press(e: PointerEvent<HTMLElement>, id: string, from: number) {
    wasDragged.current = false
    // Keeps the middle button from starting to scroll.
    if (e.button === 1) e.preventDefault()
    if (e.button !== 0 || (e.target as Element).closest('.tab-close')) return
    const boxes = buttons().map((el) => ({ left: el.offsetLeft, width: el.offsetWidth }))
    drag.current = { id, from, to: from, x: e.clientX, dx: 0, boxes, moving: false }
  }
  function pull(e: PointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d) return
    // Let go outside the tab, before it had the pointer to itself.
    if (!(e.buttons & 1)) return drop(e.currentTarget, false)
    if (!d.moving) {
      if (Math.abs(e.clientX - d.x) < SLOP || d.boxes.length < 2) return
      d.moving = true
      e.currentTarget.setPointerCapture(e.pointerId)
      strip.current!.dataset.dragging = ''
      e.currentTarget.dataset.held = ''
    }
    const own = d.boxes[d.from]!
    const end = d.boxes.at(-1)!
    d.dx = Math.max(d.boxes[0]!.left - own.left, Math.min(end.left + end.width - own.width - own.left, e.clientX - d.x))
    const middle = own.left + d.dx + own.width / 2
    const at = d.boxes.findIndex((b) => middle < b.left + b.width)
    d.to = at < 0 ? d.boxes.length - 1 : at
    buttons().forEach((el, i) => {
      const past = i > d.from && i <= d.to ? -own.width : i < d.from && i >= d.to ? own.width : 0
      el.style.transform = `translateX(${i === d.from ? d.dx : past}px)`
    })
  }
  function drop(el: HTMLElement, keep: boolean) {
    const d = drag.current
    drag.current = undefined
    if (!d?.moving) return
    wasDragged.current = true
    delete strip.current!.dataset.dragging
    delete el.dataset.held
    for (const b of buttons()) b.style.transform = ''
    const left = d.boxes[d.from]!.left + d.dx
    if (keep && d.to !== d.from) {
      const ids = shown.map((r) => r.id).filter((id) => id !== d.id)
      ids.splice(d.to, 0, d.id)
      // Brought into place by the slide below, not by the list.
      forgetPlaces(strip.current!)
      flushSync(() => setDropped({ of: tabs, ids }))
      move(d.id, d.to)
    }
    slideFrom(el, left - el.offsetLeft, 0)
  }
  function onKeyDown(e: React.KeyboardEvent<HTMLElement>, id: string, i: number) {
    const focus = (n: number) => buttons()[n]?.querySelector<HTMLElement>('.tab-name')?.focus()
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (by && e.ctrlKey && e.shiftKey) move(id, Math.max(0, Math.min(shown.length - 1, i + by)))
    else if (by) focus((i + by + shown.length) % shown.length)
    else if (e.key === 'Home') focus(0)
    else if (e.key === 'End') focus(shown.length - 1)
    else if (e.key === 'Delete') close(id)
    else return
    e.preventDefault()
  }
  return (
    <>
      <div
        className="tabs"
        role="tablist"
        aria-label={t('打开的仓库')}
        ref={strip}
        onWheel={(e) => {
          if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        <span className="tab-pill" ref={pill} aria-hidden="true" />
        {shown.map((r, i) => {
          const mark = marks[r.id] ?? {}
          const open = r.id === active
          const state = [
            mark.missing && t('文件夹不存在'),
            mark.busy && t('正在{op}', { op: mark.busy }),
            mark.dirty && t('有未提交的更改'),
            !!mark.ahead && t('{count} 个提交待推送', { count: mark.ahead }),
          ].filter(Boolean)
          return (
            <div
              key={r.id}
              className="tab"
              role="presentation"
              data-open={open || undefined}
              onPointerDown={(e) => press(e, r.id, i)}
              onPointerMove={pull}
              onPointerUp={(e) => drop(e.currentTarget, true)}
              onPointerCancel={(e) => drop(e.currentTarget, false)}
              onAuxClick={(e) => e.button === 1 && close(r.id)}
              onContextMenu={(e) => context(e, r)}
            >
              <button
                type="button"
                className="tab-name"
                role="tab"
                aria-selected={open}
                aria-label={[r.name, ...state].join('，')}
                tabIndex={open || (!active && !i) ? 0 : -1}
                {...tip([r.path, ...state].join('\n'))}
                // A press of a key has no detail; only a click that ends a drag is left out.
                onClick={(e) => !(e.detail && wasDragged.current) && !open && select(r.id)}
                onKeyDown={(e) => onKeyDown(e, r.id, i)}
              >
                <strong data-text={r.name}>{r.name}</strong>
                {twice.has(r.name) && <small>{parentFolder(r.path)}</small>}
                {mark.missing ? (
                  <IconWarn className="tab-warn" />
                ) : mark.busy ? (
                  <span className="spinner" aria-hidden="true" />
                ) : (
                  mark.dirty && <i className="tab-dot" aria-hidden="true" />
                )}
                {!!mark.ahead && <span className="tab-ahead">↑{mark.ahead}</span>}
              </button>
              <button
                type="button"
                className="tab-close"
                tabIndex={-1}
                aria-label={t('关闭标签 {name}', { name: r.name })}
                {...tip(t('关闭标签'), { shortcut: open ? keyLabel('closeTab') : undefined })}
                onClick={() => close(r.id)}
              >
                <IconClose />
              </button>
            </div>
          )
        })}
      </div>
      {crowded && <IconButton icon={IconChevronDown} label={t('全部标签')} aria-haspopup="menu" onClick={all} />}
    </>
  )
}
