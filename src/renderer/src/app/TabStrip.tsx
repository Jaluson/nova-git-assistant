import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconChevronDown, IconClose, IconFolder, IconWarn } from '@/icons'
import { useTx } from '@/lib/i18n'
import { useFlip } from '@/motion/flip'
import { useSharedIndicator } from '@/motion/indicator'
import { IconButton } from '@/ui/Button'
import { tip } from '@/ui/Tooltip'

/** What a tab says about the repositories of its workspace beside the name. */
export type TabMark = { dirty?: boolean; ahead?: number; busy?: string; missing?: boolean }
export type Tab = { id: string; name: string; hint: string }
type Props = {
  tabs: readonly Tab[]
  active: string
  marks: Record<string, TabMark>
  select: (id: string) => void
  /** Closes a tab. */
  shut: (id: string) => void
  /** Opens the menu of a tab at a point. */
  context: (e: React.MouseEvent, id: string) => void
  /** Lists every tab, once they no longer all fit. */
  all: (e: React.MouseEvent) => void
}

/** The workspaces. */
export function TabStrip({ tabs, active, marks, select, shut, context, all }: Props) {
  const t = useTx()
  const strip = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const [crowded, setCrowded] = useState(false)
  useSharedIndicator(strip, pill, '.tab[data-open]')
  // A tab that appears grows in, one that goes shrinks away, and the rest close up.
  useFlip(strip)

  useEffect(() => {
    const el = strip.current!
    // With one tab or none there is nothing to list, whatever the pill left behind measures.
    const look = () => setCrowded(tabs.length > 1 && el.scrollWidth > el.clientWidth + 1)
    look()
    const observer = new ResizeObserver(look)
    observer.observe(el)
    return () => observer.disconnect()
  }, [tabs.length])
  useLayoutEffect(() => {
    strip.current?.querySelector('.tab[data-open]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, tabs.length])

  function onKeyDown(e: React.KeyboardEvent<HTMLElement>, i: number) {
    const names = [...strip.current!.querySelectorAll<HTMLElement>('.tab:not([data-ghost]) .tab-name')]
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (by) names[(i + by + names.length) % names.length]?.focus()
    else if (e.key === 'Home') names[0]?.focus()
    else if (e.key === 'End') names.at(-1)?.focus()
    else return
    e.preventDefault()
  }
  return (
    <>
      <div
        className="tabs"
        role="tablist"
        aria-label={t('工作空间')}
        ref={strip}
        onWheel={(e) => {
          if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        <span className="tab-pill" ref={pill} aria-hidden="true" />
        {tabs.map((tab, i) => {
          const mark = marks[tab.id] ?? {}
          const open = tab.id === active
          const state = [
            mark.missing && t('有仓库的文件夹不存在'),
            mark.busy && t('正在{op}', { op: mark.busy }),
            mark.dirty && t('有未提交的更改'),
            !!mark.ahead && t('{count} 个提交待推送', { count: mark.ahead }),
          ].filter(Boolean)
          return (
            <div
              key={tab.id}
              className="tab"
              role="presentation"
              data-open={open || undefined}
              data-mark={open ? 'tab' : undefined}
              onContextMenu={(e) => context(e, tab.id)}
              // The middle button closes a tab, as in a browser; pressing it must not start scrolling.
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => e.button === 1 && shut(tab.id)}
            >
              <button
                type="button"
                className="tab-name"
                role="tab"
                aria-selected={open}
                aria-label={[tab.name, ...state].join('，')}
                tabIndex={open || (!active && !i) ? 0 : -1}
                {...tip([tab.hint, ...state].join('\n'))}
                onClick={() => !open && select(tab.id)}
                onKeyDown={(e) => onKeyDown(e, i)}
              >
                <IconFolder className="tab-icon" aria-hidden="true" />
                <strong data-text={tab.name}>{tab.name}</strong>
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
                aria-label={t('关闭 {name} 标签', { name: tab.name })}
                {...tip(t('关闭标签'))}
                onClick={() => shut(tab.id)}
              >
                <IconClose aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </div>
      {crowded && <IconButton icon={IconChevronDown} label={t('全部工作空间')} aria-haspopup="menu" onClick={all} />}
    </>
  )
}
