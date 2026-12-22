import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Copy, GitBranch, Terminal } from 'lucide-react'
import type { Status } from '../../shared/ipc'
import { tx } from '../../shared/i18n'
import { shortcuts } from './shortcuts'
import { Ago } from './Ago'
import { errorText, useLogs, useProgress, type LogEntry } from './session'
import { T, useLangPrefs, useTx, useTxPrimary } from './i18n'

const api = window.nova

export function WindowControls({ onError }: { onError: (message: string) => void }) {
  const t = useTx()
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    let pending = true
    const unsubscribe = api.onMaximized((value) => {
      pending = false
      setMaximized(value)
    })
    api
      .isMaximized()
      .then((value) => {
        if (pending) setMaximized(value)
      })
      .catch((e) => onError(errorText(e)))
    return () => {
      pending = false
      unsubscribe()
    }
  }, [onError])
  const control = (op: Parameters<typeof api.windowControl>[0]) =>
    api.windowControl(op).catch((e) => onError(errorText(e)))
  const restore = t('还原窗口')
  const maximize = t('最大化')
  return (
    <div className="window-controls" role="group" aria-label={t('窗口控制')}>
      <button title={t('最小化')} aria-label={t('最小化')} onClick={() => control('minimize')}>
        <span className="caption caption-min" aria-hidden="true" />
      </button>
      <button
        title={maximized ? restore : maximize}
        aria-label={maximized ? restore : maximize}
        onClick={() => control('toggleMaximize')}
      >
        <span className={'caption ' + (maximized ? 'caption-restore' : 'caption-max')} aria-hidden="true" />
      </button>
      <button className="window-close" title={t('关闭窗口')} aria-label={t('关闭窗口')} onClick={() => control('close')}>
        <span className="caption caption-close" aria-hidden="true" />
      </button>
    </div>
  )
}

export function ShortcutList({ replay }: { replay: () => void }) {
  return (
    <>
      <dl className="pad keys">
        {Object.values(shortcuts).map(({ keys, label }) => (
          <div key={label}>
            <dt>
              <T>{label}</T>
            </dt>
            <dd>
              {keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <footer className="pad keys-foot">
        <button className="secondary" onClick={replay}>
          <T>重新显示新手引导</T>
        </button>
      </footer>
    </>
  )
}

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
          <CircleAlert />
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
  fetched: Record<string, number>
  openChanges: () => void
  cancel: () => void
  openLogs: () => void
  /** The background task list button. */
  tasks?: ReactNode
  /** Whose progress the end of the bar shows: the open repository, or '' while cloning. */
  progressKey?: string
}) {
  const t = useTx()
  const count = status?.changes.length ?? 0
  const branch = status
    ? status.detached
      ? t('分离 HEAD · {branch}', { branch: status.branch || '未提交' })
      : status.branch || t('未提交')
    : t('未打开仓库')
  return (
    <footer className="statusbar">
      <span className="branch" title={branch}>
        <GitBranch />
        <span className="ref-name">{branch}</span>
      </span>
      {status && (
        <span
          className="upstream"
          title={status.upstream ? t('上游 {upstream}', { upstream: status.upstream }) : t('当前分支没有上游')}
        >
          <span className="ref-name">{status.upstream || t('无上游')}</span>
          {status.upstream &&
            (status.ahead || status.behind ? (
              <span className="sync-state">{`↑${status.ahead} ↓${status.behind}`}</span>
            ) : (
              <span className="sync-state" data-clean>
                <CircleCheck aria-hidden="true" />
                <T>已同步</T>
              </span>
            ))}
        </span>
      )}
      <div className="spacer" />
      {status && (
        <button
          className="summary"
          data-dirty={!!count}
          aria-label={t('查看工作区更改')}
          title={count ? t('{count} 个文件有改动，单击查看', { count }) : t('工作区没有改动')}
          onClick={openChanges}
        >
          {count ? <span className="dot" aria-hidden="true" /> : <CircleCheck />}
          <span className="num">{count ? <T vars={{ count }}>{'{count} 个改动'}</T> : <T>干净</T>}</span>
        </button>
      )}
      {/* Announces the count to screen readers when staging or a refresh changes it. */}
      <span className="sr-only" role="status" aria-live="polite">
        {status ? (count ? t('{count} 个文件有改动', { count }) : t('工作区干净')) : ''}
      </span>
      {status && !!status.remotes.length && (
        <span className="last-fetch" title={t('最近一次 Fetch 或 Pull 的时间')}>
          {fetched[id] ? (
            <>
              <T>上次获取</T> <Ago date={new Date(fetched[id]).toISOString()} />
            </>
          ) : (
            <T>尚未获取</T>
          )}
        </span>
      )}
      {tasks}
      <Outcome busy={busy} loading={loading} error={error} id={progressKey} />
      {busy && (
        <button onClick={cancel}>
          <T>取消任务</T>
        </button>
      )}
      <button title={t('操作日志')} onClick={openLogs}>
        <Terminal />
        <T>日志</T>
      </button>
    </footer>
  )
}

/** The session log: newest first, filterable, one entry copyable at a time. */
export function LogPanel({ copy }: { copy: (text: string) => void }) {
  const t = useTx()
  const tp = useTxPrimary()
  const prefs = useLangPrefs()
  const logs = useLogs()
  const [query, setQuery] = useState('')
  const [errorsOnly, setErrorsOnly] = useState(false)
  // Logs keep their Chinese source with variables; each one is rendered in the current languages.
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return logs.filter(
      (l) => (!errorsOnly || l.level === 'error') && (!q || tx(l.text, prefs, l.vars).toLowerCase().includes(q)),
    )
  }, [logs, query, errorsOnly, prefs])
  const plain = (l: LogEntry) => tx(l.text, prefs, l.vars)
  const line = (l: LogEntry) => `${l.time}  ${plain(l)}`
  return (
    <div className="pad logpanel">
      <div className="log-tools">
        <input
          type="search"
          aria-label={t('筛选日志')}
          placeholder={tp('筛选日志')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="ws-check">
          <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
          <T>只看错误</T>
        </label>
        <button className="secondary" disabled={!shown.length} onClick={() => copy(shown.map(line).join('\n\n'))}>
          <Copy />
          <T>复制全部</T>
        </button>
      </div>
      <div className="logs selectable" tabIndex={0} aria-label={t('日志内容')}>
        {shown.length ? (
          shown.map((l, i) => (
            <div key={i} className="log-entry" data-level={l.level}>
              <time>{l.time}</time>
              <pre>
                <T vars={l.vars}>{l.text}</T>
              </pre>
              <button title={t('复制此条')} aria-label={t('复制此条日志')} onClick={() => copy(plain(l))}>
                <Copy />
              </button>
            </div>
          ))
        ) : (
          <div className="hint">{logs.length ? <T>没有匹配的日志</T> : <T>本次会话暂无操作</T>}</div>
        )}
      </div>
    </div>
  )
}
