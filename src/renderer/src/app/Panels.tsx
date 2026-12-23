import { useMemo, useState } from 'react'
import { IconCopy } from '@/icons'
import { tx } from '@shared/i18n'
import { T, useLangPrefs, useTx, useTxPrimary } from '@/lib/i18n'
import { shortcuts } from '@/lib/shortcuts'
import { tip } from '@/ui/Tooltip'
import { type LogEntry, useLogs } from '@/git/session'

export function ShortcutList({ replay }: { replay: () => void }) {
  const t = useTx()
  const tp = useTxPrimary()
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = Object.values(shortcuts).filter(({ keys, label }) => !q || `${label} ${t(label)} ${keys.join(' ')}`.toLowerCase().includes(q))
  return (
    <>
      <div className="pad keys-search">
        <input type="search" autoFocus aria-label={t('搜索快捷键')} placeholder={tp('按名称或按键搜索')} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <dl className="pad keys">
        {shown.map(({ keys, label }) => (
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
        {!shown.length && (
          <div className="hint">
            <T>没有匹配的快捷键</T>
          </div>
        )}
      </dl>
      <footer className="pad keys-foot">
        <button className="secondary" onClick={replay}>
          <T>重新显示新手引导</T>
        </button>
      </footer>
    </>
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
          <IconCopy />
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
              <button {...tip(t('复制此条'))} aria-label={t('复制此条日志')} onClick={() => copy(plain(l))}>
                <IconCopy />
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
