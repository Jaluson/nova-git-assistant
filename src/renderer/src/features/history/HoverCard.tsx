// Owner: R3. The card shown when the pointer rests on a commit row (or the keyboard focuses one).
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconBranch, IconTag } from '@/icons'
import type { Commit } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { fullTime } from '@/lib/format'
import { Avatar } from '@/ui/Avatar'
import { FloatGlass } from '@/ui/Glass'
import { useRead } from '@/git/useRead'
import { parseMessage } from '@/git/commitMessage'
import { type Shared, short } from './types'
import { Signature } from './Signature'

const WIDTH = 360
const GAP = 8
const EDGE = 8
/** Most names of "contains" shown before "more". */
export const CONTAINS_SHOWN = 6

/** The subject line and the rest of a full commit message. */
export const splitMessage = (message: string) => {
  const at = message.indexOf('\n')
  return at < 0 ? { subject: message.trim(), body: '' } : { subject: message.slice(0, at).trim(), body: message.slice(at + 1).trim() }
}

type Place = { left: number; top: number; origin: string }

/**
 * Where a card of `size` goes next to `anchor`: to the right of it when there is room, else to the left, else below
 * or above; kept inside the window. `origin` is the card's corner nearest the anchor, so it grows out of the row.
 */
export function placeCard(anchor: DOMRect, size: { width: number; height: number }, win = { width: innerWidth, height: innerHeight }): Place {
  const clampY = (y: number) => Math.max(EDGE, Math.min(y, win.height - size.height - EDGE))
  const room = (side: 'right' | 'left') => (side === 'right' ? win.width - anchor.right : anchor.left) - GAP - EDGE
  const side = room('right') >= size.width ? 'right' : room('left') >= size.width ? 'left' : undefined
  if (side) {
    const top = clampY(anchor.top)
    const left = side === 'right' ? anchor.right + GAP : anchor.left - GAP - size.width
    const y = Math.max(0, Math.min(anchor.top + anchor.height / 2 - top, size.height))
    return { left, top, origin: `${side === 'right' ? 'left' : 'right'} ${y}px` }
  }
  // Too narrow beside the row: below it, or above when that fits better.
  const below = win.height - anchor.bottom >= anchor.top
  const top = clampY(below ? anchor.bottom + GAP : anchor.top - GAP - size.height)
  const left = Math.max(EDGE, Math.min(anchor.left, win.width - size.width - EDGE))
  return { left, top, origin: `${Math.max(0, Math.min(anchor.left + anchor.width / 2 - left, size.width))}px ${below ? 'top' : 'bottom'}` }
}

/** Card for `commit`, placed next to `anchor` (the row's bounding box). Rendered by the list while hovering. */
export function HoverCard({ commit, anchor, shared, id }: { commit: Commit; anchor: DOMRect; shared: Shared; id?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<Place>()
  // The card grows when the detail arrives; keep it inside the window and re-place it.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => setPlace(placeCard(anchor, { width: el.offsetWidth, height: el.offsetHeight }))
    fit()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : undefined
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [anchor])
  return (
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className="hx-card float"
      data-fade
      data-testid="hover-card"
      data-ready={place ? '' : undefined}
      style={{ width: Math.min(WIDTH, innerWidth - 2 * EDGE), left: place?.left ?? 0, top: place?.top ?? 0, transformOrigin: place?.origin }}
    >
      <FloatGlass />
      <CardBody commit={commit} shared={shared} />
    </div>
  )
}

function CardBody({ commit, shared }: { commit: Commit; shared: Shared }) {
  const t = useTx()
  // Read on demand and only for this hovered commit; a commit's detail never changes, so it is cached.
  const { data, message } = useRead(shared.id, shared.status, { op: 'detail', hash: commit.hash })
  const { subject, body } = useMemo(() => splitMessage(data?.message ?? ''), [data?.message])
  const { blocks, trailers } = useMemo(() => parseMessage(body), [body])
  const text = blocks.map((b) => (b.kind === 'p' ? b.text : b.items.map((x) => '• ' + x).join('\n'))).join('\n\n')
  const sameCommitter = commit.committer === commit.author && commit.committerDate === commit.date
  return (
    <>
      <div className="hx-card-head">
        <Avatar name={commit.author} small />
        <div>
          <div className="hx-card-title">{subject || commit.subject}</div>
          <div className="hx-card-meta">
            <span>{commit.author}</span>
            <span>{fullTime(commit.date)}</span>
            <code>{short(commit.hash)}</code>
          </div>
        </div>
      </div>
      {!sameCommitter && (
        <div className="hx-card-meta">
          <T vars={{ name: commit.committer, time: fullTime(commit.committerDate) }}>{'提交者 {name} · {time}'}</T>
        </div>
      )}
      {data ? (
        <>
          {text && <p className="hx-card-body">{text}</p>}
          <Signature signature={data.signature} className="hx-card-sign" />
          {!!trailers.length && (
            <dl className="hx-card-trailers">
              {trailers.map((tr, i) => (
                <div key={i}>
                  <dt>{tr.key}</dt>
                  <dd>{tr.name ?? tr.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      ) : (
        message
      )}
      <Containing commit={commit} shared={shared} label={t('包含于')} />
    </>
  )
}

/** Branches, remote branches and tags that contain the commit, read when the card is shown. */
function Containing({ commit, shared, label }: { commit: Commit; shared: Shared; label: string }) {
  const { data, message, failed } = useRead(shared.id, shared.status, { op: 'contains', hash: commit.hash })
  if (failed) return <div className="hx-card-contains">{message}</div>
  if (!data) return null
  const names = [
    ...data.branches.map((name) => ({ name, tag: false })),
    ...data.remotes.map((name) => ({ name, tag: false })),
    ...data.tags.map((name) => ({ name, tag: true })),
  ]
  if (!names.length) return null
  const rest = names.length - CONTAINS_SHOWN
  return (
    <div className="hx-card-contains" role="group" aria-label={label}>
      <span className="hx-card-label">
        <T>包含于</T>
      </span>
      {names.slice(0, CONTAINS_SHOWN).map(({ name, tag }) => (
        <span key={(tag ? 't:' : 'b:') + name} className="hx-card-ref">
          {tag ? <IconTag aria-hidden="true" /> : <IconBranch aria-hidden="true" />}
          {name}
        </span>
      ))}
      {(rest > 0 || data.more) && (
        <span className="hx-card-more">{rest > 0 ? <T vars={{ count: rest }}>{'另有 {count} 个'}</T> : <T>更多</T>}</span>
      )}
    </div>
  )
}
