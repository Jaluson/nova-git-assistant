import type { MouseEvent, ReactNode } from 'react'
import type { Action, Command, State, Status } from '@shared/ipc'
import { branchFolders, fullTime } from '@/lib/format'
import { T, useTx } from '@/lib/i18n'
import { IconChevronDown, IconFolder, IconGlobe, IconMore } from '@/icons'
import { menuAt, menuFrom, type Options, type Popup } from '@/ui/Menu'
import type { Form } from '@/ui/Dialog'
import { tip } from '@/ui/Tooltip'

/** What every part of the sidebar acts with. */
export type SideTools = {
  state: State
  manage: (a: Action) => Promise<State | undefined> | void
  /** Runs a Git command in the open repository, or in the repository `rid` when given. */
  write: (c: Command, rid?: string, onDeclined?: () => void) => Promise<string | null> | void
  popup: (p: Popup) => void
  prompt: (f: Form) => void
  copy: (text: string) => void
}
/** Branches drawn before the rest is asked for. */
export const BRANCH_LIMIT = 300

/** Same folder, ignoring the separator, a trailing separator and (on Windows paths) case. */
export function samePath(a: string, b: string) {
  const norm = (p: string) => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return /^[a-z]:/i.test(s) ? s.toLowerCase() : s
  }
  return norm(a) === norm(b)
}
/** The button at the end of a row that opens the row's menu. `label` is a template for `name`. */
export function RowMenu({ title, label, name, items, popup }: { title: string; label: string; name: string; items: Options; popup: SideTools['popup'] }) {
  const t = useTx()
  return (
    <button {...tip(t(title))} aria-label={t(label, { name })} onClick={(e) => popup(menuFrom(e, items, name))}>
      <IconMore />
    </button>
  )
}
/** The button of a section's heading that has more than one action. */
export function HeadMenu({ label, items, popup, busy }: { label: string; items: Options; popup: SideTools['popup']; busy?: boolean }) {
  const t = useTx()
  return (
    <button {...tip(t(label))} aria-label={t(label)} aria-haspopup="menu" aria-busy={busy} onClick={(e) => popup(menuFrom(e, items, t(label)))}>
      {busy ? <span className="spinner" aria-hidden="true" /> : <IconMore />}
    </button>
  )
}
type Branch = Status['branches'][number]
/** The hint of a branch: its last commit and its upstream, then `more` about what can be done with it. */
export function branchTip(t: ReturnType<typeof useTx>, b: Branch, ...more: string[]) {
  const { ahead, behind, upstream } = b
  return [
    b.name,
    b.subject ? `${b.subject}${b.author ? ` · ${b.author}` : ''}` : '',
    b.date ? t('最近提交 {date}', { date: fullTime(b.date) }) : '',
    b.gone ? t('上游分支已在远程删除') : '',
    upstream
      ? ahead || behind
        ? t('上游 {upstream}（领先 {ahead}，落后 {behind}）', { upstream, ahead, behind })
        : t('上游 {upstream}（已同步）', { upstream })
      : '',
    ...more,
  ]
    .filter(Boolean)
    .join('\n')
}
/** Branches in folders by the first part of their name after `prefix`. Only what is shown is grouped: `row` gets the branch itself. */
export function folderRows<B extends Branch>(list: B[], prefix: string, row: (b: B, nested: boolean) => ReactNode): ReactNode[] {
  if (list[0]?.remote && !prefix) return list.map((b) => row(b, false))
  const groups = branchFolders(list.map((branch) => ({ name: branch.name.slice(prefix.length), branch })))
  // Flat, so that a row is known by its own key: a nested list is known by its place, and a row that goes would have
  // every one after it built anew.
  return groups.flatMap(({ folder, items }): ReactNode =>
    folder ? (
      <details key={'f' + folder} className="folder" open>
        <summary>
          <IconChevronDown aria-hidden="true" />
          <IconFolder aria-hidden="true" />
          <span>{folder}</span>
          <small>{items.length}</small>
        </summary>
        {items.map(({ branch }) => row(branch, true))}
      </details>
    ) : (
      items.map(({ branch }) => row(branch, false))
    ),
  )
}
/**
 * For a row that does nothing on a left click: its menu answers the right button and the ⋯ at its end. Enter and Space
 * on the row still open it; they arrive as a click with no click count.
 */
export const menuByKey = (items: Options, popup: SideTools['popup']) => (e: MouseEvent) => {
  if (!e.detail) popup(menuAt(e, items))
}

/** A remote with its branches (`children`) under it. */
export function RemoteRow({ name, url, count, items, popup, children }: { name: string; url: string; count: number; items: Options; popup: SideTools['popup']; children: ReactNode }) {
  return (
    <div className="remote-block" data-node>
      <div className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
        <button data-head {...tip(url)} onClick={menuByKey(items, popup)}>
          <IconGlobe />
          <span>{name}</span>
          <small>{count || ''}</small>
        </button>
        <RowMenu title="远程操作" label="{name} 远程操作" name={name} items={items} popup={popup} />
      </div>
      {!!count && <div className="nested">{children}</div>}
    </div>
  )
}
/** How far a branch is from its upstream, or that the upstream is gone. */
export function Track({ ahead, behind, gone }: { ahead: number; behind: number; gone?: boolean }) {
  const t = useTx()
  return (
    <>
      {!!ahead && (
        <small className="track" data-dir="out" aria-label={t('领先 {count}', { count: ahead })}>
          ↑{ahead}
        </small>
      )}
      {!!behind && (
        <small className="track" data-dir="in" aria-label={t('落后 {count}', { count: behind })}>
          ↓{behind}
        </small>
      )}
      {gone && (
        <small className="track" data-dir="gone" aria-label={t('上游已删除')}>
          <T>已删除</T>
        </small>
      )}
    </>
  )
}
