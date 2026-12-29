import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { headline, UNTRUSTED } from '@shared/repos'
import { IconAlert, IconCheck, IconClose, IconMore, IconWarn } from '@/icons'
import type { Status } from '@shared/ipc'
import { sideName } from '@shared/sides'
import { T, useTx } from '@/lib/i18n'
import { EASE_GROW, MOTION, reducedMotion } from '@/motion/timing'
import { lbl } from '@/ui/label'
import { menuAt, menuFrom, type Options } from '@/ui/Menu'
import { MiddleText } from '@/ui/MiddleText'
import { tip } from '@/ui/Tooltip'
import type { SideTools } from './kit'
import { operations, type Trouble, troubleCount } from './troubles'

/** Conflicted files listed by name; the rest are counted. */
const SHOWN = 50

type Props = Pick<SideTools, 'write' | 'manage' | 'popup'> & {
  /** What waits, under the row of the tree it is counted on (byRow). */
  rows: Record<string, Trouble[]>
  /** The open repository. */
  open: string
  status?: Status
  busy: boolean
  /** The changes of a repository, with this conflicted file chosen. */
  openChanges: (id: string, path?: string) => void
  showLog: () => void
  /** Reads everything again; a failure given with it is forgotten first. */
  retry: (key?: number) => void
  dismiss: (key: number) => void
}
const UNFOLD = 'nova:troubles'
/** The count that was pressed, and the row it stands on. */
type At = { row: string; dot: HTMLElement }

/** How many things wait on a row. Pressed, it grows into the sheet that lists them. */
export function TroubleDot({ row, count }: { row: string; count: number }) {
  const t = useTx()
  return (
    <button
      className="repo-count"
      data-trouble={row}
      aria-haspopup="dialog"
      aria-label={t('{count} 项待解决', { count })}
      onClick={(e) => dispatchEvent(new CustomEvent<At>(UNFOLD, { detail: { row, dot: e.currentTarget } }))}
    >
      {count}
    </button>
  )
}

/** The sheet's shape while it is still the count it came out of. */
function seed(dot: HTMLElement): Keyframe {
  const box = dot.getBoundingClientRect()
  return {
    left: box.left + 'px',
    top: box.top + 'px',
    width: box.width + 'px',
    height: box.height + 'px',
    borderRadius: box.height / 2 + 'px',
    backgroundColor: getComputedStyle(dot).backgroundColor,
  }
}
function full(el: HTMLElement): Keyframe {
  return {
    left: el.style.left,
    top: el.style.top,
    width: el.offsetWidth + 'px',
    height: el.offsetHeight + 'px',
    borderRadius: getComputedStyle(el).borderRadius,
    backgroundColor: getComputedStyle(el).backgroundColor,
  }
}
const moves = (el: HTMLElement) => !reducedMotion() && typeof el.animate === 'function'

/** The conflicts and failures behind one count, each with the ways to settle it. */
export function Incidents({ rows, open, status, busy, write, manage, popup, openChanges, showLog, retry, dismiss }: Props) {
  const t = useTx()
  const [at, setAt] = useState<At>()
  const sheet = useRef<HTMLDivElement>(null)
  const now = useRef(at)
  now.current = at
  const list = at ? (rows[at.row] ?? []) : []
  const count = troubleCount(list)

  /** Draws the sheet back into its count. */
  function fold() {
    const el = sheet.current
    const dot = now.current?.dot
    if (!el || !dot?.isConnected || !moves(el)) return setAt(undefined)
    for (const child of el.children) child.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.fast, fill: 'forwards' })
    el.animate([full(el), seed(dot)], { duration: MOTION.open, easing: EASE_GROW, fill: 'forwards' }).finished.then(
      () => setAt((shown) => (shown?.dot === dot ? undefined : shown)),
      () => {},
    )
  }
  const folding = useRef(fold)
  folding.current = fold

  useEffect(() => {
    const unfold = (e: Event) => {
      const next = (e as CustomEvent<At>).detail
      if (now.current?.dot === next.dot) folding.current()
      else setAt(next)
    }
    addEventListener(UNFOLD, unfold)
    return () => removeEventListener(UNFOLD, unfold)
  }, [])

  // Its corner stands on the count, so that the count stays put while the sheet grows out around it.
  useLayoutEffect(() => {
    const el = sheet.current
    if (!at || !el) return
    for (const running of el.getAnimations?.({ subtree: true }) ?? []) running.cancel()
    const dot = at.dot.getBoundingClientRect()
    const top = Math.max(8, Math.min(dot.top - 8, innerHeight - 240))
    el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, dot.left - 8)) + 'px'
    el.style.top = top + 'px'
    el.style.maxHeight = innerHeight - top - 8 + 'px'
    at.dot.setAttribute('aria-expanded', 'true')
    el.focus({ preventScroll: true })
    if (moves(el)) {
      el.animate([seed(at.dot), full(el)], { duration: MOTION.view, easing: EASE_GROW })
      for (const child of el.children)
        child.animate([{ opacity: 0 }, { opacity: 1 }], { delay: MOTION.fast, duration: MOTION.open, fill: 'backwards' })
    }
    return () => at.dot.removeAttribute('aria-expanded')
  }, [at])

  // A press anywhere else puts it away; the menus and questions it opens are part of it.
  useEffect(() => {
    if (!at) return
    const away = (e: PointerEvent) => {
      const on = e.target as Element
      if (sheet.current?.contains(on) || at.dot.contains(on) || on.closest?.('.popup, dialog, .toasts')) return
      folding.current()
    }
    const close = () => setAt(undefined)
    document.addEventListener('pointerdown', away, true)
    addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      removeEventListener('resize', close)
    }
  }, [at])

  // Everything settled: nothing left to show.
  useEffect(() => {
    if (at && !count) setAt(undefined)
  }, [at, count])

  if (!at || !count) return null
  const go = (id: string, path?: string) => {
    fold()
    openChanges(id, path)
  }
  const settle = (path: string): Options => [
    ['打开并解决', () => go(open, path)],
    ...(busy
      ? []
      : (['ours', 'theirs'] as const).map((side): Options[number] => {
          const { text, vars } = sideName(status?.sides, side)
          return [
            lbl('整个文件使用：{name}', { name: t(text, vars) }),
            () => void write({ op: side === 'ours' ? 'resolveOurs' : 'resolveTheirs', files: [path] }),
          ]
        })),
  ]
  const repo = (x: Trouble) => {
    const here = x.id === open
    const operation = x.operation ? operations[x.operation] : ''
    const from = here ? status?.sides?.theirs : ''
    const into = x.operation === 'revert' ? '' : status?.sides?.ours
    return (
      <div key={x.id} className="inc-repo">
        {x.name && list.length > 1 && (
          <button className="inc-name" onClick={() => go(x.id)}>
            {x.name}
          </button>
        )}
        {here && (operation || !!x.conflicts) && (
          <div className="inc-op">
            <span>
              <strong>{operation ? <T vars={{ op: operation }}>{'正在{op}'}</T> : <T>存在冲突</T>}</strong>
              {operation && from && <small {...tip(into ? from + ' → ' + into : from)}>{into ? from + ' → ' + into : from}</small>}
            </span>
            {operation && (
              <div className="inc-acts">
                <button className="secondary" disabled={busy} aria-label={t('中止{op}', { op: operation })} onClick={() => void write({ op: 'abort' })}>
                  <T>中止</T>
                </button>
                {!x.conflicts && (
                  <button className="primary" disabled={busy} onClick={() => void write({ op: 'continue' })}>
                    <IconCheck />
                    <T vars={{ op: operation }}>{'继续{op}'}</T>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {x.files.slice(0, SHOWN).map((path) => (
          <div key={path} className="inc-row" onContextMenu={(e) => popup(menuAt(e, settle(path)))}>
            <button onClick={() => go(x.id, path)} {...tip(path)}>
              <IconWarn aria-hidden="true" />
              <MiddleText text={path} />
            </button>
            <button
              className="inc-more"
              aria-label={t('更多操作')}
              aria-haspopup="menu"
              onClick={(e) => popup(menuFrom(e, settle(path), path))}
            >
              <IconMore />
            </button>
          </div>
        ))}
        {x.files.length > SHOWN && (
          <small className="inc-rest">
            <T vars={{ count: x.files.length - SHOWN }}>{'另有 {count} 个文件'}</T>
          </small>
        )}
        {!here && !!x.conflicts && (
          <div className="inc-row">
            <button onClick={() => go(x.id)}>
              <IconWarn aria-hidden="true" />
              <span>
                <T vars={{ count: x.conflicts }}>{'{count} 个冲突文件'}</T>
              </span>
            </button>
          </div>
        )}
        {x.missing && (
          <div className="inc-op">
            <span>
              <T>目录已移动或删除</T>
            </span>
            <button className="secondary" onClick={() => void manage({ op: 'locate', id: x.id })}>
              <T>重新定位</T>
            </button>
          </div>
        )}
        {x.errors.map(({ key, message }) => (
          <div key={key ?? message} className="inc-error">
            <div className="inc-said">
              <IconAlert aria-hidden="true" />
              <p className="selectable">
                <T>{headline(message)}</T>
              </p>
            </div>
            <div className="inc-acts">
              {key !== undefined && (
                <button className="secondary" onClick={showLog}>
                  <T>查看日志</T>
                </button>
              )}
              {here && !status && UNTRUSTED.test(message) && (
                <button className="secondary" onClick={() => void manage({ op: 'trust', id: x.id })}>
                  <T>信任此目录</T>
                </button>
              )}
              {here && !status && !x.missing && (
                <button className="secondary" onClick={() => void manage({ op: 'locate', id: x.id })}>
                  <T>重新定位</T>
                </button>
              )}
              {/* Trying again reads; it does not repeat what failed in a repository out of sight. */}
              {(here || key === undefined) && (
                <button className="secondary" onClick={() => retry(key)}>
                  <T>重试</T>
                </button>
              )}
              {key !== undefined && (
                <button className="inc-more" aria-label={t('关闭错误')} {...tip(t('关闭错误'))} onClick={() => dismiss(key)}>
                  <IconClose />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    )
  }
  const name = list.length === 1 ? list[0]!.name : ''
  return (
    <div
      ref={sheet}
      className="incidents"
      role="dialog"
      aria-label={t('待解决')}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        at.dot.focus()
        fold()
      }}
    >
      <div className="inc-head">
        <b className="inc-count">{count}</b>
        <strong>{name || <T>待解决</T>}</strong>
        <button className="inc-more" aria-label={t('关闭')} onClick={fold}>
          <IconClose />
        </button>
      </div>
      <div className="inc-body">{list.map(repo)}</div>
    </div>
  )
}
