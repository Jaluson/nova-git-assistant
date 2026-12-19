import { useState, type ReactNode } from 'react'
import { ArrowLeftRight, GitCommitHorizontal, GitCompareArrows, X } from 'lucide-react'
import type { Commit, Status } from '../../shared/ipc'
import { Segmented, Select, type SelectOption } from './components'
import { fullTime, relativeTime } from './format'
import { T, useTx } from './i18n'
import { FileIcon, PathLabel, Stat, WorkspaceDiff, useRead, type Menu } from './WorkspaceDiff'

/** Branches and tags to compare: local first, then remote branches, then tags. */
export function compareTargets(status: Status): SelectOption<string>[] {
  return [
    ...status.branches.filter((b) => !b.remote).map((b) => ({ value: b.name, label: b.name, tag: '本地' })),
    ...status.branches.filter((b) => b.remote).map((b) => ({ value: b.name, label: b.name, tag: '远程' })),
    ...status.tags.map((t) => ({ value: t.name, label: t.name, tag: '标签' })),
  ]
}

/** What one head shows against the base: its own read, so each chip in the list has its numbers. */
function HeadCounts({ id, status, base, head }: { id: string; status: Status; base: string; head: string }) {
  const { data } = useRead(id, status, { op: 'compare', base, head }, 'rows')
  if (!data) return null
  return (
    <small className="cmp-counts">
      ↑{data.ahead.length}
      {data.more ? '+' : ''} ↓{data.behind.length} · <T vars={{ count: data.files.length }}>{'{count} 个文件'}</T>
    </small>
  )
}

/**
 * Branches side by side from where they split. One head: its commits and the files it changed
 * since the split. Several heads: each one is compared with the base; the list picks which one
 * the files and diffs show.
 */
export function Compare({
  id,
  status,
  base,
  heads,
  pick,
  close,
  menu,
}: {
  id: string
  status: Status
  base: string
  heads: string[]
  pick: (base: string, heads: string[]) => void
  close: () => void
  menu: Menu
}) {
  const t = useTx()
  const [tab, setTab] = useState<'files' | 'commits'>('files')
  const [chosen, choose] = useState<string>()
  const [picked, setPicked] = useState<string>()
  const multi = heads.length > 1
  // The shown head: the one picked in the list, or the first one when that was removed.
  const head = picked && heads.includes(picked) ? picked : heads[0]
  const same = heads.every((h) => h === base)
  const { data, message, failed } = useRead(id, status, { op: 'compare', base: same ? 'HEAD' : base, head }, 'rows')
  const targets = compareTargets(status)
  const known = (name: string) => targets.some((t) => t.value === name)
  const files = same ? [] : (data?.files ?? [])
  const file = files.find((f) => f.path === chosen) ?? files[0]
  const commits = (list: Commit[], title: ReactNode) =>
    !!list.length && (
      <section className="cmp-commits">
        <h3>
          {title}
          <small>{list.length + (data?.more && list.length >= 300 ? '+' : '')}</small>
        </h3>
        <ul>
          {list.map((c) => {
            const ago = relativeTime(c.date)
            return (
              <li key={c.hash} title={`${c.subject}\n${c.author} · ${fullTime(c.date)}\n${c.hash}`}>
                <GitCommitHorizontal aria-hidden="true" />
                <span className="cmp-subject">{c.subject}</span>
                <small>
                  {c.author} · <T vars={ago.vars}>{ago.text}</T>
                </small>
                <code>{c.hash.slice(0, 7)}</code>
              </li>
            )
          })}
        </ul>
      </section>
    )
  // Changing the base keeps the other heads; a head that became the base is dropped when there are several.
  const changeBase = (next: string) => pick(next, multi ? heads.filter((h) => h !== next) : heads)
  const subtitle = same ? (
    <T>选择不同的分支</T>
  ) : data ? (
    <T vars={{ head, ahead: `${data.ahead.length}${data.more ? '+' : ''}`, behind: data.behind.length, files: files.length }}>
      {'{head} 领先 {ahead} · 落后 {behind} · {files} 个文件'}
    </T>
  ) : failed && !(known(base) && known(head)) ? (
    <T>有分支已不存在，请重新选择</T>
  ) : failed ? (
    <T>读取失败</T>
  ) : (
    <T>正在读取…</T>
  )
  return (
    <section className="overview compare" aria-label={t('比较分支')}>
      <header className="ov-head">
        <span className="ov-icon" aria-hidden="true">
          <GitCompareArrows />
        </span>
        <div className="ov-title">
          <h2>
            <T>比较分支</T>
          </h2>
          <small>{subtitle}</small>
        </div>
        <div className="cmp-pick">
          <Select
            label={t('基准分支')}
            value={base}
            options={known(base) ? targets : [{ value: base, label: base }, ...targets]}
            onChange={changeBase}
          />
          {!multi && (
            <>
              <button title={t('交换两边')} aria-label={t('交换两边')} onClick={() => pick(heads[0], [base])}>
                <ArrowLeftRight />
              </button>
              <Select
                label={t('比较分支')}
                value={heads[0]}
                options={known(heads[0]) ? targets : [{ value: heads[0], label: heads[0] }, ...targets]}
                onChange={(next) => pick(base, [next])}
              />
            </>
          )}
        </div>
        <button title={t('关闭比较')} aria-label={t('关闭比较')} onClick={close}>
          <X />
        </button>
      </header>
      {same ? (
        <div className="ov-empty">
          <strong>
            <T>两边是同一个分支</T>
          </strong>
          <span>
            <T>在上方换一个基准分支或比较分支。</T>
          </span>
        </div>
      ) : (
        message ?? (
          data && (
            // Keyed by the shown head: switching heads fades the new comparison in instead of swapping it in place.
            <div className="cmp-body" key={head}>
              <div className="cmp-side">
                {multi && (
                  <ul className="cmp-heads" aria-label={t('比较的分支')}>
                    {heads.map((h) => (
                      <li key={h}>
                        <button
                          aria-pressed={h === head}
                          onClick={() => {
                            setPicked(h)
                            choose(undefined)
                          }}
                        >
                          <span>{h}</span>
                          <HeadCounts id={id} status={status} base={base} head={h} />
                        </button>
                        <button
                          title={t('移除 {name}', { name: h })}
                          aria-label={t('移除 {name}', { name: h })}
                          onClick={() => pick(base, heads.filter((x) => x !== h))}
                        >
                          <X />
                        </button>
                      </li>
                    ))}
                    <li className="cmp-add">
                      <Select
                        label={t('添加分支')}
                        value=""
                        options={[
                          { value: '', label: '添加分支…' },
                          ...targets.filter((t) => t.value !== base && !heads.includes(t.value)),
                        ]}
                        onChange={(next) => next && pick(base, [...heads, next])}
                      />
                    </li>
                  </ul>
                )}
                <Segmented
                  label={t('比较内容')}
                  value={tab}
                  onChange={setTab}
                  options={[
                    ['files', <T vars={{ count: files.length }}>{'文件 {count}'}</T>],
                    ['commits', <T vars={{ count: data.ahead.length + data.behind.length }}>{'提交 {count}'}</T>],
                  ]}
                />
                {tab === 'files' ? (
                  files.length ? (
                    <ul className="cmp-files" aria-label={t('改动的文件')}>
                      {files.map((f) => (
                        <li key={f.path}>
                          <button aria-current={f === file || undefined} onClick={() => choose(f.path)}>
                            <FileIcon path={f.path} />
                            <PathLabel path={f.path} oldPath={f.oldPath} />
                            {f.added >= 0 && <Stat added={f.added} removed={f.removed} />}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="hint">
                      <T vars={{ head }}>{'{head} 自分叉以来没有改动文件'}</T>
                    </div>
                  )
                ) : (
                  <div className="cmp-lists">
                    {commits(data.ahead, <T vars={{ head }}>{'仅在 {head}'}</T>)}
                    {commits(data.behind, <T vars={{ base }}>{'仅在 {base}'}</T>)}
                    {!data.ahead.length && !data.behind.length && (
                      <div className="hint">
                        <T>两个分支指向同一个提交</T>
                      </div>
                    )}
                  </div>
                )}
              </div>
              {file ? (
                <WorkspaceDiff
                  key={head + '\0' + file.path}
                  id={id}
                  status={status}
                  path={file.path}
                  oldPath={file.oldPath}
                  side="commit"
                  range={{ base, head }}
                  menu={menu}
                />
              ) : (
                <div className="ov-empty">
                  <strong>
                    <T>没有文件差异</T>
                  </strong>
                  <span>
                    {data.behind.length ? (
                      <T vars={{ head, base }}>{'{head} 只是落后于 {base}，合并它不会带来改动。'}</T>
                    ) : (
                      <T>两边内容相同。</T>
                    )}
                  </span>
                </div>
              )}
            </div>
          )
        )
      )}
    </section>
  )
}
