// Owner: R4. Two commits, or a commit and the working tree, compared: commits between, files, and one file's diff.
import { useMemo, useState } from 'react'
import { IconCommit, IconFileDiff } from '@/icons'
import type { DetailFile } from '@shared/ipc'
import { parseDiff } from '@/lib/diffParse'
import { T, useTx } from '@/lib/i18n'
import { Avatar } from '@/ui/Avatar'
import { Ago } from '@/ui/Ago'
import { EmptyState } from '@/ui/EmptyState'
import { tip } from '@/ui/Tooltip'
import { useRead } from '@/git/useRead'
import { PathLabel } from '@/git/PathLabel'
import { Stat, StatBar } from '@/git/Stat'
import { type Shared, short } from './types'
import { RangeBar } from './RangeBar'

/** Lines beyond this are folded away: a raw range diff has no virtualisation. */
const MAX_LINES = 3000

/** A lightweight unified diff of one file, from the raw text `rangeFileDiff` returns. */
function RawDiff({ text }: { text: string }) {
  const parsed = useMemo(() => parseDiff(text), [text])
  if (parsed.binary)
    return (
      <p className="hx-detail-note">
        <T>二进制文件，不显示差异</T>
      </p>
    )
  if (!parsed.hunks.length && !parsed.notes.length)
    return (
      <p className="hx-detail-note">
        <T>此文件在两端之间没有内容差异</T>
      </p>
    )
  let shown = 0
  let cut = false
  return (
    <div className="hx-detail-diff selectable" data-testid="compare-diff">
      {parsed.notes.map((n, i) => (
        <p key={i} className="hx-detail-note">
          <T vars={n.vars}>{n.text}</T>
        </p>
      ))}
      {parsed.hunks.map((h, i) => {
        if (cut) return null
        const lines = h.lines.slice(0, Math.max(0, MAX_LINES - shown))
        shown += lines.length
        if (lines.length < h.lines.length) cut = true
        return (
          <div key={i} className="hx-detail-hunk">
            <div className="hx-detail-hunkhead">
              {h.header} {h.section}
            </div>
            {lines.map((l, j) => (
              <div key={j} className="hx-detail-line" data-kind={l.kind}>
                <span className="hx-detail-no" aria-hidden="true">
                  {l.old ?? ''}
                </span>
                <span className="hx-detail-no" aria-hidden="true">
                  {l.new ?? ''}
                </span>
                <span className="hx-detail-sign" aria-hidden="true">
                  {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ''}
                </span>
                <span className="hx-detail-code">{l.kind === 'note' ? <T>{l.text}</T> : l.text}</span>
              </div>
            ))}
          </div>
        )
      })}
      {cut && (
        <p className="hx-detail-note">
          <T vars={{ count: MAX_LINES }}>{'差异过长，只显示前 {count} 行'}</T>
        </p>
      )}
    </div>
  )
}

function FileDiffPane({ shared, from, to, file }: { shared: Shared; from: string; to: string; file: DetailFile }) {
  const { data, message } = useRead(shared.id, shared.status, {
    op: 'rangeFileDiff',
    from,
    to,
    path: file.path,
    oldPath: file.oldPath,
  })
  return (
    <section className="hx-detail-diffpane" aria-label={file.path}>
      <div className="hx-detail-diffhead">
        <PathLabel path={file.path} oldPath={file.oldPath} />
      </div>
      {data !== undefined ? <RawDiff text={data} /> : message}
    </section>
  )
}

export function CommitCompare({
  shared,
  from: fromProp,
  to: toProp,
  close,
}: {
  shared: Shared
  from: string
  /** A commit hash, or 'work' for the working tree. */
  to: string
  close: () => void
}) {
  const t = useTx()
  const [ends, setEnds] = useState({ from: fromProp, to: toProp, source: fromProp + '\0' + toProp })
  // A new comparison opened from outside replaces the local swap and working-tree choices.
  const source = fromProp + '\0' + toProp
  if (ends.source !== source) setEnds({ from: fromProp, to: toProp, source })
  const { from, to } = ends
  const [picked, pick] = useState('')
  const { data, message } = useRead(shared.id, shared.status, { op: 'compareRange', from, to })
  const files = data?.files ?? []
  const path = files.some((f) => f.path === picked) ? picked : (files[0]?.path ?? '')
  const file = files.find((f) => f.path === path)
  const total = files.reduce(
    (sum, f) => ({ added: sum.added + Math.max(0, f.added), removed: sum.removed + Math.max(0, f.removed) }),
    { added: 0, removed: 0 },
  )
  const work = to === 'work'
  const set = (next: { from: string; to: string }) => setEnds({ ...next, source })
  return (
    <section className="hx-detail-compare" data-testid="compare-panel" aria-label={t('提交比较')}>
      <RangeBar
        from={from}
        to={to}
        close={close}
        canWork={work ? toProp !== 'work' : true}
        swap={work ? undefined : () => set({ from: to, to: from })}
        toggleWork={() => set(work ? { from, to: toProp === 'work' ? from : toProp } : { from, to: 'work' })}
      />
      <div className="hx-detail-scroll">
        {data === undefined ? (
          <div className="hx-detail-pad">{message}</div>
        ) : (
          <>
            {!!data.commits.length && (
              <details className="hx-detail-commits" open={data.commits.length <= 8}>
                <summary>
                  <IconCommit aria-hidden="true" />
                  <T vars={{ count: data.commits.length }}>{'{count} 个提交'}</T>
                  {data.more && <small><T>（还有更多）</T></small>}
                </summary>
                <ul>
                  {data.commits.map((c) => (
                    <li key={c.hash}>
                      <button
                        {...tip(t('在历史中查看 {hash}', { hash: short(c.hash) }))}
                        disabled={!shared.goto}
                        onClick={() => shared.goto?.(c.hash)}
                      >
                        <Avatar name={c.author} small />
                        <code>{short(c.hash)}</code>
                        <span className="hx-detail-clip">{c.subject}</span>
                        <small>
                          <Ago date={c.date} />
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {files.length ? (
              <>
                <div className="hx-detail-summary">
                  <T vars={{ count: files.length }}>{'{count} 个文件有差异'}</T>
                  <Stat {...total} />
                  <StatBar {...total} />
                </div>
                <div data-list className="ws-files hx-detail-files">
                  {files.map((f) => (
                    <button
                      key={f.path}
                      className="ws-file"
                      data-current={f.path === path}
                      aria-pressed={f.path === path}
                      onClick={() => pick(f.path)}
                    >
                      <b className="st" data-code={f.status}>
                        {f.status}
                      </b>
                      <PathLabel path={f.path} oldPath={f.oldPath} />
                      <Stat added={f.added} removed={f.removed} />
                    </button>
                  ))}
                </div>
                {file && <FileDiffPane key={from + to + file.path} shared={shared} from={from} to={to} file={file} />}
              </>
            ) : (
              <EmptyState
                icon={<IconFileDiff aria-hidden="true" />}
                title={<T>两端没有差异</T>}
                text={work ? <T>这个提交与当前工作区的文件内容一致。</T> : <T>两个提交的文件内容相同。</T>}
                action={
                  <button className="secondary" onClick={close}>
                    <T>返回提交详情</T>
                  </button>
                }
              />
            )}
          </>
        )}
      </div>
    </section>
  )
}
