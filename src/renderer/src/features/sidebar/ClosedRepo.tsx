import type { ReactNode } from 'react'
import type { Refs, Repo } from '@shared/ipc'
import { IconBranch, IconCheck, IconFolderTree } from '@/icons'
import { branchKey, groupRemoteBranches } from '@/lib/format'
import { T, useTx } from '@/lib/i18n'
import { Group } from '@/ui/Group'
import { lbl } from '@/ui/label'
import { menuAt, type Options } from '@/ui/Menu'
import { MiddleText } from '@/ui/MiddleText'
import { SkeletonRows } from '@/ui/Skeleton'
import { tip } from '@/ui/Tooltip'
import { leaf } from '@/git/prompts/worktree'
import { BRANCH_LIMIT, branchTip, folderRows, RemoteRow, RowMenu, type SideTools, Track } from './kit'
import type { RefsState } from './repoRefs'
import { BranchBeats, BranchPulse } from './BranchPulse'
import { worktreeMenu } from './worktreeMenu'
import { WorktreeRow } from './WorktreeRow'

/**
 * The branches, worktrees and remote branches of a repository that is not open. They come from a light read
 * (`refs`), so these rows can open the repository or a worktree, copy names and remove a worktree; everything
 * else needs the repository open, where its full status is at hand.
 */
export function ClosedRepo({
  side,
  repo: r,
  info,
  reload,
  needle,
  enter,
}: {
  side: SideTools
  repo: Repo
  info?: RefsState
  reload: () => void
  /** What to look for in the branch names; empty shows every branch. */
  needle: string
  /** Opens the repository, and with `branch` checks that branch out. */
  enter: (branch?: string) => void
}) {
  const t = useTx()
  const { manage, popup, copy } = side
  const refs = info?.refs
  if (!refs)
    return info?.error ? (
      <div className="hint" role="alert">
        {t(info.error)}
      </div>
    ) : (
      <SkeletonRows rows={3} height={24} />
    )
  const match = (b: Refs['branches'][number]) => !needle || b.name.toLowerCase().includes(needle)
  const locals = refs.branches.filter((b) => !b.remote)
  const localsShown = locals.filter(match)
  const rowsOf = (list: Refs['branches'], prefix = ''): ReactNode[] => {
    const row = (b: Refs['branches'][number], nested: boolean) => {
      const { name, remote, ahead, behind, gone } = b
      const active = !remote && !refs.detached && refs.branch === name
      const elsewhere = remote ? undefined : refs.worktrees.find((w) => !w.current && w.branch === name)
      const go = () =>
        elsewhere
          ? void manage({ op: 'openWorktree', id: r.id, path: elsewhere.path })
          : enter(remote || active ? undefined : name)
      const items: Options = [
        [
          elsewhere ? lbl('打开工作树 {leaf}', { leaf: leaf(elsewhere.path) }) : remote || active ? '切换到此仓库' : '切换到此分支',
          go,
        ],
        ['复制分支名', () => copy(name)],
      ]
      const label = name.slice(prefix.length)
      const shownName = nested ? label.slice(label.indexOf('/') + 1) : label
      return (
        <div
          key={branchKey(b)}
          className={'tree' + (nested ? ' in-folder' : '')}
          onContextMenu={(e) => popup(menuAt(e, items))}
        >
          <button
            {...tip(
              branchTip(
                t,
                b,
                elsewhere
                  ? t('已在工作树 {path} 中检出，双击打开', { path: elsewhere.path })
                  : remote || active
                    ? t('双击切换到此仓库')
                    : t('双击切换到此仓库并检出'),
              ),
            )}
            onDoubleClick={go}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                go()
              }
            }}
          >
            {active ? <IconCheck /> : elsewhere ? <IconFolderTree aria-label={t('在其他工作树中检出')} /> : <IconBranch />}
            <MiddleText text={shownName} />
            <Track ahead={ahead} behind={behind} gone={gone} />
            <BranchPulse name={name} remote={remote} />
          </button>
          <RowMenu title="分支操作" label="{name} 分支操作" name={name} items={items} popup={popup} />
        </div>
      )
    }
    const shownList = list.length > BRANCH_LIMIT ? list.slice(0, BRANCH_LIMIT) : list
    const more =
      list.length > shownList.length ? (
        <div key={'more' + prefix} className="hint">
          <T vars={{ count: list.length - shownList.length }}>{'还有 {count} 个分支没有列出，可以用上方搜索框查找。'}</T>
        </div>
      ) : null
    return [...folderRows(shownList, prefix, row), more]
  }
  const { byRemote, unmatched } = groupRemoteBranches(
    refs.remotes.map((x) => x.name),
    refs.branches.filter((b) => b.remote && match(b)),
  )
  return (
    <BranchBeats id={r.id} refs={refs}>
      <Group nested id={'local:' + r.id} name="本地分支" count={locals.length} empty={!localsShown.length} forceOpen={!!needle}>
        {rowsOf(localsShown)}
      </Group>
      <Group nested id={'worktrees:' + r.id} name="工作树" count={refs.worktrees.length} empty={refs.worktrees.length < 2} folded>
        {refs.worktrees.map((w) => {
          const open = () => void manage(w.main ? { op: 'visit', id: r.id } : { op: 'openWorktree', id: r.id, path: w.path })
          return <WorktreeRow key={w.path} w={w} open={open} popup={popup} items={worktreeMenu(side, w, { open, rid: r.id, reload })} />
        })}
      </Group>
      <Group nested id={'remotes:' + r.id} name="远程" count={refs.remotes.length} folded forceOpen={!!needle}>
        {refs.remotes.map(({ name, url }) => {
          const items: Options = [
            ['切换到此仓库', () => enter()],
            ['复制名称', () => copy(name)],
            ['复制地址', () => copy(url)],
          ]
          const tracked = byRemote.get(name) ?? []
          return (
            <RemoteRow key={name} {...{ name, url, items, popup }} count={tracked.length}>
              {rowsOf(tracked, name + '/')}
            </RemoteRow>
          )
        })}
        {rowsOf(unmatched)}
      </Group>
    </BranchBeats>
  )
}
