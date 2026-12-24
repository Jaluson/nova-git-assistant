import { type ReactNode } from 'react'
import { useMorph } from '@/motion/morph'
import { IconAlert, IconCloud, IconDone, IconTerminal } from '@/icons'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { Ago } from '@/ui/Ago'
import { Glass } from '@/ui/Glass'
import { tip } from '@/ui/Tooltip'
import { useProgress } from '@/git/session'

/**
 * The status line's right end: progress while busy, and nothing once idle. Subscribes on its own.
 * Only live states show here: progress, refreshing, failure. A finished action is announced by its
 * toast, and its line stays in the log, so the status bar does not repeat it.
 */
function Outcome({ busy, loading, error, id }: { busy: string; loading: boolean; error: string; id: string }) {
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
        <>
          <IconAlert />
          <T>操作失败</T>
        </>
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
  openChanges,
  cancel,
  openLogs,
  tasks,
  progressKey = id,
}: {
  status?: Status
  id: string
  busy: string
  loading: boolean
  error: string
  fetched?: number
  openChanges: () => void
  cancel: () => void
  openLogs: () => void
  /** The background task list button. */
  tasks?: ReactNode
  /** Whose progress the end of the bar shows: the open repository, or '' while cloning. */
  progressKey?: string
}) {
  const t = useTx()
  const morph = useMorph()
  const count = status?.changes.length ?? 0
  return (
    <footer className="statusbar">
      {status && (
      <div className="island" data-glass="thin">
        <Glass />
        <span
          className="upstream"
          {...tip(status.upstream ? t('上游 {upstream}', { upstream: status.upstream }) : t('当前分支没有上游'))}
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
        <button
          className="summary"
          data-dirty={!!count}
          aria-label={t('查看工作区更改')}
          {...tip(count ? t('{count} 个文件有改动，单击查看', { count }) : t('工作区没有改动'))}
          onClick={openChanges}
        >
          {count ? <span className="dot" aria-hidden="true" /> : <IconDone />}
          <span className="num">{count ? <T vars={{ count }}>{'{count} 个改动'}</T> : <T>干净</T>}</span>
        </button>
      {!!status.remotes.length && (
        <span className="last-fetch" {...tip(t('最近一次 Fetch 或 Pull 的时间'))}>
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
      {/* Announces the count to screen readers when staging or a refresh changes it. */}
      <span className="sr-only" role="status" aria-live="polite">
        {status ? (count ? t('{count} 个文件有改动', { count }) : t('工作区干净')) : ''}
      </span>
      <div className="spacer" />
      <div className="island" data-glass="thin">
      <Glass />
      {tasks}
      <Outcome busy={busy} loading={loading} error={error} id={progressKey} />
      {busy && (
        <button ref={morph} onClick={cancel}>
          <T>取消任务</T>
        </button>
      )}
      <button {...tip(t('操作日志'))} onClick={openLogs}>
        <IconTerminal />
        <T>日志</T>
      </button>
      </div>
    </footer>
  )
}

