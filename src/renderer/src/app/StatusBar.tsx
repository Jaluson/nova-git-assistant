import { type ReactNode } from 'react'
import { useMorph } from '@/motion/morph'
import { IconAlert, IconCloud, IconCommit, IconDone } from '@/icons'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { fullTime, isStaged } from '@/lib/format'
import { Ago } from '@/ui/Ago'
import { Glass } from '@/ui/Glass'
import { tip } from '@/ui/Tooltip'
import { useProgress } from '@/git/session'

/**
 * The status line's right end: progress while busy, and nothing once idle. Subscribes on its own.
 * Only live states show here: progress, refreshing, failure. A finished action is announced by its
 * toast, and its line stays in the log, so the status bar does not repeat it.
 */
function Outcome({ busy, loading, error, id, openLogs }: { busy: string; loading: boolean; error: string; id: string; openLogs: () => void }) {
  const t = useTx()
  const progress = useProgress(id)
  return (
    <span className={'outcome' + (busy ? ' busy' : error ? ' failed' : '')} aria-live="polite">
      {busy ? (
        <>
          <span className="spinner" aria-hidden="true" />
          <T vars={{ op: busy }}>{'{op}'}</T>
          {progress.text ? ` ${progress.text}` : ''}
        </>
      ) : loading ? (
        <T>刷新中…</T>
      ) : error ? (
        <button {...tip(t('查看日志'))} onClick={openLogs}>
          <IconAlert />
          <T>操作失败</T>
        </button>
      ) : null}
    </span>
  )
}
/** Thin bar under the title bar while a Git task of the open repository (`id`) reports a percentage. */
export function ProgressLine({ busy, id }: { busy: boolean; id: string }) {
  const t = useTx()
  const { percent } = useProgress(id)
  // Stays mounted so the bar can fade and collapse instead of popping out when a task ends.
  return (
    <div
      className="progress-line"
      role="progressbar"
      aria-label={t('任务进度')}
      aria-hidden={!busy || undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent >= 0 ? percent : undefined}
      data-busy={busy || undefined}
      data-indeterminate={(busy && percent < 0) || undefined}
    >
      <i style={{ transform: percent >= 0 ? `scaleX(${percent / 100})` : undefined }} />
    </div>
  )
}
/** How far the running Fetch, Pull or Push is, on its button. Git reports each of its phases from 0 to 100. */
export function SyncPercent({ id }: { id: string }) {
  const { percent } = useProgress(id)
  return percent >= 0 ? <span className="badge sync-percent">{percent}%</span> : null
}

export function StatusBar({
  status,
  id,
  busy,
  loading,
  error,
  fetched,
  cancel,
  openLogs,
  openCommit,
  openChanges,
  tasks,
  progressKey = id,
}: {
  status?: Status
  id: string
  busy: string
  loading: boolean
  error: string
  fetched?: number
  cancel: () => void
  openLogs: () => void
  /** Shows the last commit in the history. */
  openCommit: (hash: string) => void
  openChanges: () => void
  /** The background task list button. */
  tasks?: ReactNode
  /** Whose progress the end of the bar shows: the open repository, or '' while cloning. */
  progressKey?: string
}) {
  const t = useTx()
  const morph = useMorph()
  const count = status?.changes.length ?? 0
  const head = status?.head && status.head !== '(initial)' ? status.head : ''
  /** The tip of the branch checked out; none while HEAD is detached. */
  const latest = status?.branches.find((b) => !b.remote && b.name === status.branch)
  const staged = status?.changes.filter(isStaged).length ?? 0
  const unstaged = status?.changes.filter((c) => !c.conflict && c.y !== '.').length ?? 0
  const conflicts = status?.changes.filter((c) => c.conflict).length ?? 0
  return (
    <footer className="statusbar">
      {status && (
      <div className="island" data-glass="thin">
        <Glass />
        <span
          className="upstream"
          {...tip([
              status.upstream ? t('上游 {upstream}', { upstream: status.upstream }) : t('当前分支没有上游'),
              !!status.remotes.length && (fetched ? t('上次获取 {time}', { time: fullTime(new Date(fetched).toISOString()) }) : t('尚未获取')),
            ].filter(Boolean).join('\n'))}
        >
          <IconCloud />
          <span className="ref-name">{status.upstream || t('无上游')}</span>
          {status.upstream &&
            (status.ahead || status.behind ? (
              <span className="sync-state">{`↑${status.ahead} ↓${status.behind}`}</span>
            ) : (
              <span className="sync-state" data-clean>
                <IconDone aria-hidden="true" />
                <T>已同步</T>
              </span>
            ))}
        </span>
      </div>
      )}
      {!!head && (
        <div className="island last-commit" data-glass="thin">
          <Glass />
          <button {...tip([t('在历史中查看'), latest?.subject].filter(Boolean).join('\n'))} onClick={() => openCommit(head)}>
            <IconCommit aria-hidden="true" />
            <code>{head.slice(0, 8)}</code>
            {!!latest?.subject && (
              <>
                <span className="ref-name">{latest.subject}</span>
                <span className="status-age">
                  <Ago date={latest.date} />
                </span>
              </>
            )}
          </button>
        </div>
      )}
      {/* Announces the count to screen readers when staging or a refresh changes it. */}
      <span className="sr-only" role="status" aria-live="polite">
        {status ? (count ? t('{count} 个文件有改动', { count }) : t('工作区干净')) : ''}
      </span>
      <div className="spacer" />
      {status && (
        <div className="island facts" data-glass="thin">
          <Glass />
          <button {...tip(t('查看工作区'))} onClick={openChanges}>
            {count ? (
              <>
                {!!conflicts && (
                  <span className="status-conflicts">
                    <T>冲突</T> <b>{conflicts}</b>
                  </span>
                )}
                <span>
                  <T>已暂存</T> <b>{staged}</b>
                </span>
                <span>
                  <T>未暂存</T> <b>{unstaged}</b>
                </span>
              </>
            ) : (
              <T>工作区干净</T>
            )}
          </button>
          {!!status.remotes.length && (
            <span className="status-fetched">
              {fetched ? (
                <>
                  <T>上次获取</T> <Ago date={new Date(fetched).toISOString()} />
                </>
              ) : (
                <T>尚未获取</T>
              )}
            </span>
          )}
        </div>
      )}
      {/* Out of sight while it holds nothing (frame.css). */}
      <div className="island activity" data-glass="thin">
      <Glass />
      {tasks}
      <Outcome busy={busy} loading={loading} error={error} id={progressKey} openLogs={openLogs} />
      {busy && (
        <button ref={morph} onClick={cancel}>
          <T>取消任务</T>
        </button>
      )}
      </div>
    </footer>
  )
}

