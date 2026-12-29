import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { IconSparkle } from '@/icons'
import { tx } from '@shared/i18n'
import { CopyButton } from '@/ui/CopyButton'
import { ClearButton } from '@/ui/EmptyState'
import { T, useLangPrefs, useTx, useTxPrimary } from '@/lib/i18n'
import { type ShortcutGroup, shortcutGroups, type ShortcutId, shortcuts } from '@/lib/shortcuts'
import { useFlip } from '@/motion/flip'
import { tip } from '@/ui/Tooltip'
import { type LogEntry, useLogs } from '@/git/session'
import { AiPanel } from '@/git/AiPanel'

/** Key names as they are printed on the keys, where that differs from the event's name. */
const keyCaps: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc' }

/** One section of the shortcut panel: a row per action, each key of a combination on its own cap. */
function ShortcutSection({ group, rows }: { group: ShortcutGroup; rows: (typeof shortcuts)[ShortcutId][] }) {
  const list = useRef<HTMLDListElement>(null)
  useFlip(list, { exits: false })
  return (
    <section>
      <h3>
        <T>{shortcutGroups[group]}</T>
      </h3>
      {group === 'history' && (
        <p>
          <T>焦点在提交历史中时生效</T>
        </p>
      )}
      <dl ref={list}>
        {rows.map(({ keys, label }) => (
          <div key={label}>
            <dt>
              <T>{label}</T>
            </dt>
            <dd>
              {keys.map((combo, i) => (
                <Fragment key={combo}>
                  {i > 0 && <i>/</i>}
                  <span>
                    {combo.split('+').map((k) => (
                      <kbd key={k}>{keyCaps[k] ?? k}</kbd>
                    ))}
                  </span>
                </Fragment>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function ShortcutList({ replay }: { replay: () => void }) {
  const t = useTx()
  const tp = useTxPrimary()
  const [query, setQuery] = useState('')
  const columns = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  // The dialog opens after its content has first been laid out: one more render, so the rows' places are known by the
  // time typing moves them.
  const [, setOpened] = useState(false)
  useEffect(() => setOpened(true), [])
  useFlip(columns, { exits: false })
  const q = query.trim().toLowerCase()
  const shown = Object.values(shortcuts).filter(({ keys, label }) => !q || `${label} ${t(label)} ${keys.map((k) => `${k} ${keyCaps[k] ?? ''}`).join(' ')}`.toLowerCase().includes(q))
  return (
    <>
      <div className="pad keys-search">
        <input ref={search} type="search" autoFocus aria-label={t('搜索快捷键')} placeholder={tp('按名称或按键搜索')} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="pad keys">
        <div className="keys-columns" ref={columns}>
          {(Object.keys(shortcutGroups) as ShortcutGroup[]).map((group) => {
            const rows = shown.filter((s) => s.group === group)
            return rows.length ? <ShortcutSection key={group} group={group} rows={rows} /> : null
          })}
          {!shown.length && (
            <div className="hint">
              <T>没有匹配的快捷键</T>
              <ClearButton field={search} clear={() => setQuery('')} />
            </div>
          )}
        </div>
      </div>
      <footer className="pad keys-foot">
        <button className="secondary" onClick={replay}>
          <T>重新显示新手引导</T>
        </button>
      </footer>
    </>
  )
}

/** The session log: newest first, filterable, one entry copyable at a time. */
export function LogPanel({ copy }: { copy: (text: string) => Promise<boolean> }) {
  const t = useTx()
  const tp = useTxPrimary()
  const prefs = useLangPrefs()
  const logs = useLogs()
  const [query, setQuery] = useState('')
  const [errorsOnly, setErrorsOnly] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  /** The failure being explained. It is held here, not in the list, whose rows move as entries arrive. */
  const [explaining, explain] = useState<LogEntry>()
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
          ref={search}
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
        <CopyButton className="secondary" disabled={!shown.length} copy={() => copy(shown.map(line).join('\n\n'))}>
          <T>复制全部</T>
        </CopyButton>
      </div>
      {explaining && (
        <AiPanel
          key={line(explaining)}
          title="AI 解释错误"
          request={(job) => ({ op: 'diagnose', error: plain(explaining).slice(0, 20_000), job })}
          close={() => explain(undefined)}
        />
      )}
      <div className="logs selectable" tabIndex={0} aria-label={t('日志内容')}>
        {shown.length ? (
          shown.map((l, i) => (
            <div key={i} className="log-entry" data-level={l.level}>
              <time>{l.time}</time>
              <pre>
                <T vars={l.vars}>{l.text}</T>
              </pre>
              <span className="log-actions">
                {l.level === 'error' && (
                  <button type="button" {...tip(t('AI 解释这条错误'))} aria-label={t('AI 解释这条错误')} onClick={() => explain(l)}>
                    <IconSparkle />
                  </button>
                )}
                <CopyButton {...tip(t('复制此条'))} aria-label={t('复制此条日志')} copy={() => copy(plain(l))} />
              </span>
            </div>
          ))
        ) : (
          <div className="hint">
            {logs.length ? <T>没有匹配的日志</T> : <T>本次会话暂无操作</T>}
            {!!logs.length && (
              <ClearButton
                label="清除搜索和筛选"
                field={search}
                clear={() => {
                  setQuery('')
                  setErrorsOnly(false)
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
