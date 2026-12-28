// The history of one file: a timeline of the commits that changed it and the diff of the chosen one.
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import { IconCommit, IconListTree, IconLog, IconTurnOn, IconWarn } from '@/icons'
import type { FileCommit } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { usePersisted } from '@/lib/persist'
import { fullTime } from '@/lib/format'
import { Switch } from '@/ui/Switch'
import { SkeletonRows } from '@/ui/Skeleton'
import { EmptyState } from '@/ui/EmptyState'
import { Glide } from '@/ui/Glide'
import { Avatar } from '@/ui/Avatar'
import { Ago } from '@/ui/Ago'
import { tip } from '@/ui/Tooltip'
import { Stat } from '@/git/Stat'
import { PathLabel } from '@/git/PathLabel'
import { WorkspaceDiff } from '@/features/diff'
import { type Shared, short } from './types'
import { PanelHead } from './Blame'

const PAGE = 50

const statusText: Record<string, string> = {
  A: '新增',
  M: '修改',
  D: '删除',
  R: '重命名',
  C: '复制',
  T: '类型变更',
}

type Page = { items: FileCommit[]; more: boolean; loading: boolean; error?: string }

export function FileHistory(props: { shared: Shared; path: string; hash?: string; close: () => void }) {
  // A different file, or the same one seen from another commit, starts clean: its own pages, selection and request counter.
  return <FileHistoryView key={`${props.path}\0${props.hash ?? ''}`} {...props} />
}

function FileHistoryView({ shared, path, hash, close }: { shared: Shared; path: string; hash?: string; close: () => void }) {
  const t = useTx()
  const [follow, setFollow] = usePersisted('file-history-follow', true)
  const [page, setPage] = useState<Page>({ items: [], more: false, loading: true })
  const [picked, setPicked] = useState<string>()
  const request = useRef(0)
  const list = useRef<HTMLOListElement>(null)

  // Reading is by the repository's refs only through `status`; a newer request makes any older answer void.
  const load = useCallback(
    (skip: number) => {
      const mine = ++request.current
      setPage((p) => ({ ...(skip === 0 ? { items: [], more: false } : p), loading: true, error: undefined }))
      window.nova.run(shared.id, { op: 'fileHistory', path, skip, follow, hash }).then(
        (items) => {
          if (request.current !== mine) return
          setPage((p) => ({
            items: skip === 0 ? items : [...p.items, ...items],
            more: items.length >= PAGE,
            loading: false,
          }))
        },
        (error) => {
          if (request.current !== mine) return
          setPage((p) => ({ ...p, loading: false, error: String(error).replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/, '') }))
        },
      )
    },
    [shared.id, path, follow, hash],
  )
  useEffect(() => {
    load(0)
    return () => {
      request.current++
    }
  }, [load])

  const { items } = page
  const selected = items.find((c) => c.hash === picked) ?? items.find((c) => c.hash === hash) ?? items[0]

  const move = (e: KeyboardEvent<HTMLOListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const at = items.findIndex((c) => c.hash === selected?.hash)
    const next = items[at + (e.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    e.preventDefault()
    setPicked(next.hash)
    list.current?.querySelector<HTMLElement>(`[data-hash="${next.hash}"]`)?.focus()
  }

  const retry = (
    <div className="ws-note ws-error selectable" role="alert">
      <IconWarn aria-hidden="true" />
      <span>{page.error}</span>
      <button className="secondary" onClick={() => load(items.length)}>
        <IconTurnOn aria-hidden="true" />
        <T>重试</T>
      </button>
    </div>
  )

  return (
    <section className="hx-blame-panel" data-testid="file-history" aria-label={t('文件历史：{path}', { path })}>
      <PanelHead
        icon={<IconLog />}
        title={path}
        sub={<T>文件历史</T>}
        close={close}
      >
        <label className="hx-blame-opt">
          <span>
            <T>跟踪改名</T>
          </span>
          <Switch label="跟踪改名" checked={follow} onChange={setFollow} />
        </label>
      </PanelHead>
      <div className="hx-blame-split">
        <div className="hx-blame-timeline-wrap">
          {page.error && items.length === 0 ? (
            retry
          ) : items.length === 0 && page.loading ? (
            <SkeletonRows rows={8} height={44} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<IconLog aria-hidden="true" />}
              title={<T>这个文件还没有历史</T>}
              text={<T>它可能还没有提交过，或路径不在当前仓库中。</T>}
            />
          ) : (
            <Glide chosen=".hx-blame-node[data-selected] > button">
              <ol className="hx-blame-timeline" ref={list} aria-label={t('改动过此文件的提交')} onKeyDown={move}>
                {items.map((c) => (
                  <li key={c.hash + '\0' + c.path} className="hx-blame-node" data-selected={c.hash === selected?.hash || undefined}>
                    <button
                      data-hash={c.hash}
                      aria-current={c.hash === selected?.hash}
                      tabIndex={c.hash === selected?.hash ? 0 : -1}
                      onClick={() => setPicked(c.hash)}
                    >
                      <Avatar name={c.author} small />
                      <span className="hx-blame-node-text">
                        <strong {...tip(c.subject)}>{c.subject}</strong>
                        <span className="hx-blame-node-meta">
                          {c.author} · <span {...tip(fullTime(c.date))}><Ago date={c.date} /></span> · <code>{short(c.hash)}</code>
                        </span>
                        <span className="hx-blame-node-meta">
                          <span className={'hx-blame-status s-' + c.status[0]}>
                            <T>{statusText[c.status[0]] ?? '修改'}</T>
                          </span>
                          <Stat added={c.added} removed={c.removed} />
                          {c.oldPath && c.oldPath !== c.path && (
                            <span className="hx-blame-rename" {...tip(`${c.oldPath} → ${c.path}`)}>
                              {c.oldPath} → {c.path}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
                {page.error && <li>{retry}</li>}
                {page.loading && (
                  <li>
                    <SkeletonRows rows={2} height={44} />
                  </li>
                )}
                {page.more && !page.loading && !page.error && (
                  <li className="hx-blame-more">
                    <button className="secondary" onClick={() => load(items.length)}>
                      <T>加载更多</T>
                    </button>
                  </li>
                )}
              </ol>
            </Glide>
          )}
        </div>
        <div className="hx-blame-diff">
          {selected && (
            <>
              <div className="hx-blame-diff-bar">
                <span className="hx-blame-diff-path">
                  <PathLabel path={selected.path} oldPath={selected.oldPath} />
                </span>
                {shared.goto && (
                  <button className="secondary" onClick={() => shared.goto!(selected.hash)}>
                    <IconCommit aria-hidden="true" />
                    <T>在历史中查看</T>
                  </button>
                )}
                {/* A commit that deleted the file has no version of it to look at. */}
                {shared.open && selected.status[0] !== 'D' && (
                  <button
                    className="secondary"
                    onClick={() => shared.open!({ kind: 'blame', path: selected.path, hash: selected.hash })}
                  >
                    <IconListTree aria-hidden="true" />
                    <T>此版本的 Blame</T>
                  </button>
                )}
              </div>
              <div className="hx-blame-diff-body">
                <WorkspaceDiff
                  key={selected.hash + '\0' + selected.path}
                  id={shared.id}
                  status={shared.status}
                  path={selected.path}
                  oldPath={selected.oldPath}
                  side="commit"
                  hash={selected.hash}
                  menu={shared.context}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
