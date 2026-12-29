// The card shown when the pointer rests on a commit row (or the keyboard focuses one).
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconBranch, IconTag } from '@/icons'
import type { Commit } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { fullTime } from '@/lib/format'
import { EDGE, type Place, placeCard } from '@/lib/place'
import { Avatar } from '@/ui/Avatar'
import { MiddleText } from '@/ui/MiddleText'
import { HoverSurface, type Reach } from '@/ui/Hover'
import { useRead } from '@/git/useRead'
import { parseMessage } from '@/git/commitMessage'
import { type Shared, short } from './types'
import { Signature } from './Signature'

const WIDTH = 360
/** Most names of "contains" shown before "more". */
export const CONTAINS_SHOWN = 6

/** The subject line and the rest of a full commit message. */
export const splitMessage = (message: string) => {
  const at = message.indexOf('\n')
  return at < 0 ? { subject: message.trim(), body: '' } : { subject: message.slice(0, at).trim(), body: message.slice(at + 1).trim() }
}

/** Card for `commit`, placed next to `anchor` (the row's bounding box). Rendered by the list while hovering. */
export function HoverCard({
  commit,
  anchor,
  shared,
  id,
  leaving,
  reach,
  onLeave,
}: {
  commit: Commit
  anchor: DOMRect
  shared: Shared
  id?: string
  leaving?: boolean
  reach: Reach
  /** The pointer moved out of the card again. */
  onLeave: () => void
}) {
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
    <HoverSurface
      reach={reach}
      onLeave={onLeave}
      ref={ref}
      id={id}
      role="tooltip"
      className="hx-card"
      data-fade
      data-leaving={leaving || undefined}
      data-testid="hover-card"
      data-ready={place ? '' : undefined}
      style={{ width: Math.min(WIDTH, innerWidth - 2 * EDGE), left: place?.left ?? 0, top: place?.top ?? 0, transformOrigin: place?.origin }}
    >
      <CardBody commit={commit} shared={shared} />
    </HoverSurface>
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
          <div className="hx-card-title selectable">{subject || commit.subject}</div>
          <div className="hx-card-meta selectable">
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
          {text && <p className="hx-card-body selectable">{text}</p>}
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
          <MiddleText text={name} />
        </span>
      ))}
      {(rest > 0 || data.more) && (
        <span className="hx-card-more">{rest > 0 ? <T vars={{ count: rest }}>{'另有 {count} 个'}</T> : <T>更多</T>}</span>
      )}
    </div>
  )
}
