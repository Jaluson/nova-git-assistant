// What is marked to stay out of merges: a toolbar button and the panel it opens, to look through the marks and tidy them.
import { useId, useRef, useState } from 'react'
import { IconBranch, IconClose, IconCommit, IconEyeOff } from '@/icons'
import type { MarkedCommit } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { fullTime } from '@/lib/format'
import { useFlip } from '@/motion/flip'
import { useHeld } from '@/motion/held'
import { Ago } from '@/ui/Ago'
import { EmptyState } from '@/ui/EmptyState'
import { FloatGlass } from '@/ui/Glass'
import { tip } from '@/ui/Tooltip'
import { setIgnored, setIgnoredBranches, useIgnoredBranches, useIgnoredCommits } from '@/git/ignoredMerge'
import { useRead } from '@/git/useRead'
import { useDropPanel } from './dropPanel'
import { type Shared, short } from './types'

type Marks = { commits: string[]; branches: string[] }
/** Commits still to be decided on come first; what no merge can bring in any more comes last. */
const ORDER: Record<MarkedCommit['state'], number> = { waiting: 0, merged: 1, lost: 2 }
const STATES: Record<MarkedCommit['state'], string> = { waiting: '', merged: '已在当前分支', lost: '不在任何分支' }

type ListProps = {
  shared: Shared
  commits: ReadonlySet<string>
  branches: ReadonlySet<string>
  remove: (marks: Marks) => void
  view: (hash: string) => void
  viewBranch: (name: string) => void
  /** What no longer stands for anything, for the button that clears it. */
  stale: (marks: Marks) => void
}

function List({ shared, commits, branches, remove, view, viewBranch, stale }: ListProps) {
  const t = useTx()
  const asked = [...commits]
  const { data, message, failed, loading } = useRead(shared.id, shared.status, { op: 'markedCommits', hashes: asked }, 'rows')
  // The answer read before stays up while the one for fewer marks is read.
  const { value } = useHeld({ data, asked }, loading)
  const known = (value.data ?? []).filter((c) => commits.has(c.hash))
  const answered = new Set((value.data ?? []).map((c) => c.hash))
  /** Marked commits that Git no longer has. A mark set since that read is not one of them. */
  const missing = value.data ? value.asked.filter((h) => commits.has(h) && !answered.has(h)) : []
  known.sort((a, b) => ORDER[a.state] - ORDER[b.state] || Date.parse(b.committerDate) - Date.parse(a.committerDate))
  const names = [...branches].sort((a, b) => a.localeCompare(b))
  const exists = new Set(shared.status.branches.map((b) => b.name))
  const root = useRef<HTMLDivElement>(null)
  useFlip(root, { crumbles: true })
  stale({
    commits: [...missing, ...known.filter((c) => c.state === 'lost').map((c) => c.hash)],
    branches: names.filter((n) => !exists.has(n)),
  })

  const drop = (label: string, run: () => void) => (
    <button type="button" className="hx-icon" aria-label={label} {...tip(t('取消忽略合并'))} onClick={run}>
      <IconClose aria-hidden="true" />
    </button>
  )
  return (
    <div ref={root}>
      {!!names.length && (
        <section aria-label={t('分支')}>
          <h4 className="hx-ig-title">
            <T>分支</T>
          </h4>
          <ul className="hx-ul-list">
            {names.map((name) => (
              <li key={name} className="hx-ig-row" data-testid="ignored-branch" data-name={name}>
                <button type="button" className="hx-ig-view" disabled={!exists.has(name)} onClick={() => viewBranch(name)}>
                  <IconBranch aria-hidden="true" />
                  <span className="ws-clip">{name}</span>
                  {!exists.has(name) && (
                    <small className="hx-ig-state">
                      <T>分支已不存在</T>
                    </small>
                  )}
                </button>
                {drop(t('取消忽略 {name}', { name }), () => remove({ commits: [], branches: [name] }))}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!commits.size && (
        <section aria-label={t('提交')}>
          <h4 className="hx-ig-title">
            <T>提交</T>
          </h4>
          {failed || !value.data ? (
            message
          ) : (
            <ul className="hx-ul-list">
              {known.map((c) => (
                <li key={c.hash} className="hx-ig-row" data-testid="ignored-commit" data-hash={c.hash} data-state={c.state}>
                  <button type="button" className="hx-ig-view" onClick={() => view(c.hash)}>
                    <IconCommit aria-hidden="true" />
                    <span className="hx-ig-text">
                      <span className="ws-clip">{c.subject || <T>（无标题）</T>}</span>
                      <small>
                        <code>{short(c.hash)}</code>
                        <span className="ws-clip">{c.author}</span>
                        <span {...tip(fullTime(c.date))}>
                          <Ago date={c.date} />
                        </span>
                      </small>
                    </span>
                    {STATES[c.state] && (
                      <small className="hx-ig-state">
                        <T>{STATES[c.state]}</T>
                      </small>
                    )}
                  </button>
                  {drop(t('取消忽略 {name}', { name: short(c.hash) }), () => remove({ commits: [c.hash], branches: [] }))}
                </li>
              ))}
              {missing.map((hash) => (
                <li key={hash} className="hx-ig-row" data-testid="ignored-commit" data-hash={hash} data-state="missing">
                  <span className="hx-ig-view">
                    <IconCommit aria-hidden="true" />
                    <code>{short(hash)}</code>
                    <small className="hx-ig-state">
                      <T>提交已不存在</T>
                    </small>
                  </span>
                  {drop(t('取消忽略 {name}', { name: short(hash) }), () => remove({ commits: [hash], branches: [] }))}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

export function IgnoredPanel({ shared, gotoBranch }: { shared: Shared; gotoBranch: (name: string) => void }) {
  const t = useTx()
  const id = useId()
  const commits = useIgnoredCommits(shared.id)
  const branches = useIgnoredBranches(shared.id)
  const count = commits.size + branches.size
  /** The marks last taken off here, so they can be put back while the panel stays open. */
  const [removed, setRemoved] = useState<Marks>()
  const [stale, setStale] = useState<Marks>({ commits: [], branches: [] })
  const { trigger, panel, open } = useDropPanel((next) => {
    if (!next) setRemoved(undefined)
  })
  const staleCount = stale.commits.length + stale.branches.length
  const mark = (marks: Marks, on: boolean) => {
    if (marks.commits.length) setIgnored(shared.id, marks.commits, on)
    if (marks.branches.length) setIgnoredBranches(shared.id, marks.branches, on)
  }
  const remove = (marks: Marks) => {
    mark(marks, false)
    setRemoved(marks)
  }
  /** The list works this out as it draws; only a change is kept, or each keeping would draw it again. */
  const found = (next: Marks) => {
    if (JSON.stringify(next) !== JSON.stringify(stale)) queueMicrotask(() => setStale(next))
  }
  const close = () => panel.current?.hidePopover()
  const label = count ? t('忽略合并的标记（{count}）', { count }) : t('忽略合并的标记')
  return (
    <>
      <button
        ref={trigger}
        className="ws-tool hx-tool"
        data-testid="ignored-button"
        popoverTarget={id}
        aria-label={label}
        {...tip(t('忽略合并的标记：查看和整理'))}
      >
        <IconEyeOff aria-hidden="true" />
        {!!count && <span className="badge accent">{count}</span>}
      </button>
      <div ref={panel} id={id} popover="auto" className="hx-ul hx-ig float" data-pop data-own-keys data-testid="ignored-panel" role="dialog" aria-label={t('忽略合并的标记')}>
        <FloatGlass />
        <header className="hx-panel-head">
          <strong>
            <T>忽略合并</T>
          </strong>
          <span className="spacer" />
          {staleCount > 0 && (
            <button type="button" className="secondary" data-testid="ignored-clean" {...tip(t('取消已不存在或不在任何分支上的标记'))} onClick={() => remove(stale)}>
              <T vars={{ count: staleCount }}>{'清理失效（{count}）'}</T>
            </button>
          )}
          <button type="button" className="secondary" data-testid="ignored-clear" disabled={!count} onClick={() => remove({ commits: [...commits], branches: [...branches] })}>
            <T>清空</T>
          </button>
        </header>
        {removed && (
          <p className="hx-ul-note hx-ig-undo" role="status">
            <T vars={{ count: removed.commits.length + removed.branches.length }}>{'已取消 {count} 个标记'}</T>
            <button
              type="button"
              className="hx-link"
              data-testid="ignored-undo"
              onClick={() => {
                mark(removed, true)
                setRemoved(undefined)
              }}
            >
              <T>撤销</T>
            </button>
          </p>
        )}
        <div className="hx-ul-scroll">
          {!open ? null : !count ? (
            <EmptyState
              icon={<IconEyeOff aria-hidden="true" />}
              title={<T>没有忽略合并的标记</T>}
              text={<T>在历史中右键提交，或在侧栏右键分支，选择「忽略合并」。</T>}
            />
          ) : (
            <List
              shared={shared}
              commits={commits}
              branches={branches}
              remove={remove}
              stale={found}
              view={(hash) => {
                close()
                shared.goto?.(hash)
              }}
              viewBranch={(name) => {
                close()
                gotoBranch(name)
              }}
            />
          )}
        </div>
      </div>
    </>
  )
}
