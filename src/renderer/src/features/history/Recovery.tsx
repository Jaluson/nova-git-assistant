// Bringing back what was discarded: the tabs beside the operation log for discarded changes and lost commits.
import { useEffect, useState } from 'react'
import { IconBranchPlus, IconChevronDown, IconCommit, IconEye, IconTurnBack, IconUndo } from '@/icons'
import type { Command, Output, TrashEntry } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { parseDiff } from '@/lib/diffParse'
import { fullTime } from '@/lib/format'
import { SkeletonRows } from '@/ui/Skeleton'
import { MoreRows } from '@/ui/MoreRows'
import { Ago } from '@/ui/Ago'
import { EmptyState } from '@/ui/EmptyState'
import { tip } from '@/ui/Tooltip'
import { errorText } from '@/git/session'
import { opName } from '@/git/ops'
import { type Shared, short } from './types'
import { branchFromPrompt } from './commitActions'

export type RecoveryTab = 'log' | 'trash' | 'lost'
/** Asked for before the history is on screen; the panel takes it when it mounts. */
let wanted: RecoveryTab | undefined
export const takeWanted = () => {
  const tab = wanted
  wanted = undefined
  return tab
}
/** Opens the recovery panel on a tab, now or as soon as the history shows. */
export function askRecovery(tab: RecoveryTab) {
  wanted = tab
  dispatchEvent(new Event('nova:recover'))
}

/** Reads a list again whenever `version` changes; an older answer arriving late never replaces a newer one. */
function useList<O extends 'trashLog' | 'lostCommits'>(id: string, op: O, version: unknown) {
  const [state, setState] = useState<{ list?: Output[O]; error?: string }>({})
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    window.nova.run(id, { op } as Extract<Command, { op: O }>).then(
      (list) => live && setState({ list: list as Output[O] }),
      (e) => live && setState((s) => ({ ...s, error: errorText(e) })),
    )
    return () => {
      live = false
    }
  }, [id, op, version, attempt])
  return { ...state, retry: () => setAttempt((n) => n + 1) }
}

const MAX_LINES = 200
/** What restoring one file would change in it. */
function Preview({ id, entry, path }: { id: string; entry: string; path: string }) {
  const [state, setState] = useState<{ text?: string; error?: string }>({})
  useEffect(() => {
    let live = true
    window.nova.run(id, { op: 'trashDiff', id: entry, path }).then(
      (text) => live && setState({ text }),
      (e) => live && setState({ error: errorText(e) }),
    )
    return () => {
      live = false
    }
  }, [id, entry, path])
  if (state.error)
    return (
      <p className="hx-rc-note" role="alert">
        <T>{state.error}</T>
      </p>
    )
  if (state.text === undefined) return <SkeletonRows rows={2} height={18} />
  const diff = parseDiff(state.text)
  const lines = diff.hunks.flatMap((h) => h.lines)
  if (diff.binary || !lines.length)
    return (
      <p className="hx-rc-note">{diff.binary ? <T>二进制文件，无法预览。</T> : <T>和文件现在的内容相同。</T>}</p>
    )
  return (
    <div className="hx-rc-diff">
      {lines.slice(0, MAX_LINES).map((l, i) => (
        <code key={i} data-kind={l.kind}>
          {(l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ') + l.text}
        </code>
      ))}
      {lines.length > MAX_LINES && (
        <p className="hx-rc-note">
          <T vars={{ count: lines.length - MAX_LINES }}>{'另有 {count} 行未显示'}</T>
        </p>
      )}
    </div>
  )
}

const SHOWN_FILES = 5
function TrashItem({ shared, entry, busy, restore }: { shared: Shared; entry: TrashEntry; busy: boolean; restore: (files?: string[]) => void }) {
  const t = useTx()
  const [open, setOpen] = useState('')
  const [all, setAll] = useState(false)
  const iso = new Date(entry.time).toISOString()
  const files = all ? entry.files : entry.files.slice(0, SHOWN_FILES)
  return (
    <li className="hx-ul-entry" data-testid="trash-entry" data-id={entry.id}>
      <div className="hx-ul-main">
        <strong>
          <T>{opName(entry.op)}</T>
          <small>{entry.branch}</small>
        </strong>
        <time dateTime={iso} {...tip(fullTime(iso))}>
          <Ago date={iso} />
        </time>
      </div>
      <ul className="hx-rc-files">
        {files.map((file) => (
          <li key={file}>
            <div>
              <button className="hx-rc-file" aria-expanded={open === file} {...tip(file)} onClick={() => setOpen(open === file ? '' : file)}>
                <IconChevronDown aria-hidden="true" />
                <span>{file}</span>
              </button>
              {entry.files.length > 1 && (
                <button className="ws-tool" disabled={busy} {...tip(t('只恢复这个文件'))} aria-label={t('只恢复 {file}', { file })} onClick={() => restore([file])}>
                  <IconTurnBack />
                </button>
              )}
            </div>
            {open === file && <Preview id={shared.id} entry={entry.id} path={file} />}
          </li>
        ))}
        {entry.files.length > files.length && (
          <li>
            <MoreRows within=".hx-rc-files" row=".hx-rc-file" at={files.length} expand={() => setAll(true)}>
              <T vars={{ count: entry.files.length - files.length }}>{'另有 {count} 个文件'}</T>
            </MoreRows>
          </li>
        )}
      </ul>
      <div className="hx-ul-actions">
        <button className="secondary" disabled={busy} aria-busy={busy || undefined} onClick={() => restore()}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <IconTurnBack aria-hidden="true" />}
          {entry.files.length > 1 ? <T>全部恢复</T> : <T>恢复</T>}
        </button>
      </div>
    </li>
  )
}

export function TrashList({ shared, version, changed, count }: { shared: Shared; version: unknown; changed: () => void; count: (n: number) => void }) {
  const { list, error, retry } = useList(shared.id, 'trashLog', version)
  const [busy, setBusy] = useState(false)
  useEffect(() => count(list?.length ?? 0), [list, count])
  if (error) return <EmptyState error title={<T>无法读取丢弃的更改</T>} text={<T>{error}</T>} retry={retry} />
  if (!list) return <SkeletonRows rows={4} height={48} />
  if (!list.length)
    return <EmptyState icon={<IconUndo aria-hidden="true" />} title={<T>没有丢弃过更改</T>} text={<T>丢弃文件或选中的行、冲突时整个采用一方、中止合并之前，都会先在这里留一份副本。</T>} />
  return (
    <ul className="hx-ul-list">
      {list.map((entry) => (
        <TrashItem
          key={entry.id}
          {...{ shared, entry, busy }}
          restore={async (files) => {
            setBusy(true)
            await shared.write({ op: 'trashRestore', id: entry.id, ...(files?.length && { files: files as [string, ...string[]] }) })
            setBusy(false)
            changed()
          }}
        />
      ))}
    </ul>
  )
}

export function LostList({ shared, version, close }: { shared: Shared; version: unknown; close: () => void }) {
  const t = useTx()
  const { list, error, retry } = useList(shared.id, 'lostCommits', version)
  if (error) return <EmptyState error title={<T>无法读取丢失的提交</T>} text={<T>{error}</T>} retry={retry} />
  if (!list) return <SkeletonRows rows={4} height={48} />
  if (!list.length)
    return <EmptyState icon={<IconCommit aria-hidden="true" />} title={<T>没有丢失的提交</T>} text={<T>被重置、改写或随分支删除的提交，在 Git 清理之前会列在这里。</T>} />
  return (
    <ul className="hx-ul-list">
      {list.map((c) => (
        <li key={c.hash} className="hx-ul-entry" data-testid="lost-commit" data-hash={c.hash}>
          <div className="hx-ul-main">
            <strong {...tip(c.subject)}>{c.subject || <T>（无说明）</T>}</strong>
            <time dateTime={c.committerDate} {...tip(fullTime(c.committerDate))}>
              <Ago date={c.committerDate} />
            </time>
          </div>
          <small className="hx-ul-reason">
            <code>{short(c.hash)}</code> {c.author}
          </small>
          <div className="hx-ul-actions">
            {shared.goto && (
              <button
                className="secondary"
                aria-label={t('查看提交 {hash}', { hash: short(c.hash) })}
                onClick={() => {
                  close()
                  shared.goto!(c.hash)
                }}
              >
                <IconEye aria-hidden="true" />
                <T>查看</T>
              </button>
            )}
            {c.parents.length < 2 && (
              <button className="secondary" onClick={() => void shared.write({ op: 'cherryPick', hash: c.hash })}>
                <IconCommit aria-hidden="true" />
                <T>拣选到当前分支</T>
              </button>
            )}
            <button className="secondary" 
              onClick={() => {
                // The prompt is a dialog of its own; the panel would stay above it.
                close()
                branchFromPrompt(shared, c)
              }}
            >
              <IconBranchPlus aria-hidden="true" />
              <T>新建分支</T>
            </button>
          </div>
        </li>
      ))}
    </ul>
  )
}
