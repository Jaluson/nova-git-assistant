import { type HTMLAttributes, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { IconBranch, IconBrush, IconCheck, IconChevronDown, IconClose, IconFolder, IconFolderTree, IconPlus, IconRepo, IconSearch, IconStar, IconWarn } from '@/icons'
import type { Repo, Status } from '@shared/ipc'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { readStored, writeStored } from '@/lib/persist'
import { branchKey, groupRemoteBranches } from '@/lib/format'
import { keyLabel } from '@/lib/shortcuts'
import { scrollEdges } from '@/motion/edges'
import { useSharedIndicator } from '@/motion/indicator'
import { grouped as groupedMenu, menuAt, type Options, submenu } from '@/ui/Menu'
import type { Notice } from '@/ui/Toast'
import { lbl } from '@/ui/label'
import { MiddleText } from '@/ui/MiddleText'
import { Group } from '@/ui/Group'
import { tip } from '@/ui/Tooltip'
import { ClearButton } from '@/ui/EmptyState'
import { type TagRemotes } from '@/git/useTagRemotes'
import type { Stash } from '@/git/context'
import { groupPrompt } from '@/git/prompts/group'
import { groupSections } from '@/git/repoList'
import { branchPrompt, switchBranch } from '@/git/prompts/branch'
import { worktreePrompt } from '@/git/prompts/worktree'
import { remotePrompt } from '@/git/prompts/remote'
import { SkeletonRows } from '@/ui/Skeleton'
import { branchMenu } from './branchMenu'
import { BranchBeats, BranchPulse } from './BranchPulse'
import { ClosedRepo } from './ClosedRepo'
import { BRANCH_LIMIT, branchTip, folderRows, RowMenu, samePath, type SideTools, Track } from './kit'
import { RemotesSection } from './RemotesSection'
import { useRepoRefs } from './repoRefs'
import { StashSection } from './StashSection'
import { TagsSection } from './TagsSection'
import { worktreeMenu } from './worktreeMenu'
import { WorktreeRow } from './WorktreeRow'

type Props = SideTools & {
  status?: Status
  add: Options
  /** Opens the branch comparison: heads compared with base (default: the current branch). */
  compare?: (heads: string[], base?: string) => void
  /** Opens the history limited to these branches. */
  openHistory: (names: string[]) => void
  /** Opens the history with this commit selected. */
  revealCommit: (hash: string) => void
  /** What the remotes were last found to have of the tags. */
  tagRemotes: TagRemotes
  /** Opens the dialogs that merge branches, in order, into the current one, choosing each one's commits. */
  merge: (names: string[]) => void
  notify: (note: Notice) => void
  /** Drop handlers of a branch row, for commits dragged from the history. */
  commitDrop: (branch: string) => HTMLAttributes<HTMLElement>
  /** The view of what a stash holds. */
  stashView: (stash: Stash, close: () => void) => ReactNode
}
/** Most branches one comparison or one batch action takes; more is refused with a message. */
const MAX_COMPARE = 20
const MAX_BATCH = 50
export function Sidebar({
  state,
  status,
  manage,
  write,
  popup,
  prompt,
  add,
  copy,
  compare,
  openHistory,
  revealCommit,
  tagRemotes,
  merge,
  notify,
  commitDrop,
  stashView,
}: Props) {
  const side: SideTools = { state, manage, write, popup, prompt, copy }
  const [query, search] = useState('')
  const t = useTx()
  const tp = useTxPrimary()
  const needle = query.trim().toLowerCase()
  // Branch rows chosen with Ctrl/⌘ or Shift; keys are 'l' + name (local) or 'r' + name (remote).
  const [selection, setSelection] = useState<string[]>([])
  const [anchor, setAnchor] = useState('')
  const [stash, viewStash] = useState<Stash>()
  const [folded, setFolded] = useState<string[]>(() => readStored('repo-groups-folded', [] as string[]))
  const current = state.active
  const repoItems = (r: Repo): Options => {
    const live = r.id === current && status ? status : undefined
    const settings: Options = [
      [r.star ? '取消收藏' : '收藏', () => manage({ op: 'star', id: r.id })],
      ['设置分组…', () => groupPrompt(prompt, manage, [r], state.repos)],
    ]
    if (live)
      settings.push(
        live.speedup.untrackedCache || live.speedup.fsmonitor
          ? ['关闭 Git 加速', () => write({ op: 'speedup', enable: false })]
          : ['开启 Git 加速…', () => write({ op: 'speedup', enable: true })],
      )
    settings.push(['重新定位…', () => manage({ op: 'locate', id: r.id })])
    return groupedMenu(
      r.id === current ? [] : [['切换到此仓库', () => manage({ op: 'visit', id: r.id })]],
      live ? liveRepoItems(live) : [],
      [
        ['打开所在目录', () => manage({ op: 'open', id: r.id })],
        ['在外部编辑器中打开', () => manage({ op: 'openEditor', id: r.id })],
        ['在终端中打开', () => manage({ op: 'openTerminal', id: r.id })],
        ['复制路径', () => copy(r.path)],
      ],
      submenu('仓库设置', settings),
      [['从列表移除（不删除文件）', () => manage({ op: 'forget', id: r.id }), 'danger']],
    )
  }
  // A linked worktree that has an entry in the list nests under the repository it belongs to; its
  // folder is one row of that repository's worktrees. One without its repository listed stays a row of its own.
  const parentOf = (r: Repo) =>
    r.worktreeOf
      ? state.repos.find((x) => x.id !== r.id && !x.worktreeOf && samePath(x.path, r.worktreeOf!))
      : undefined
  const kidsOf = (r: Repo) => state.repos.filter((x) => parentOf(x)?.id === r.id)
  const roots = state.repos.filter((r) => !parentOf(r))
  const openEntry = state.repos.find((r) => r.id === current)
  /** The tree node holding the open repository: itself, or the repository it is a worktree of. */
  const liveRoot = openEntry && (parentOf(openEntry) ?? openEntry)
  const liveId = liveRoot?.id
  // The node holding the open repository is unfolded, unless it was folded by hand since it was opened. The others
  // are folded, except the ones unfolded by hand; those are remembered across sessions.
  const [openIds, setOpenIds] = useState<string[]>(() => readStored('repo-tree-unfolded', [] as string[]))
  const [foldedLive, setFoldedLive] = useState(false)
  useEffect(() => setFoldedLive(false), [liveId])
  const setOpen = (id: string, open: boolean) => {
    if (id === liveId) setFoldedLive(!open)
    if (openIds.includes(id) === open || (open && id === liveId)) return
    const next = open ? [...openIds, id] : openIds.filter((k) => k !== id)
    writeStored('repo-tree-unfolded', next)
    setOpenIds(next)
  }
  const isOpen = (id: string) => (id === liveId ? !foldedLive || !!needle : openIds.includes(id))
  // Open nodes other than the open repository read their branches and worktrees without opening them.
  const wanted = roots.filter((r) => r.id !== liveId && openIds.includes(r.id) && !state.missing.includes(r.id)).map((r) => r.id)
  const changeKey = useMemo(
    () =>
      status
        ? [status.head, ...status.branches.map((b) => b.name), ...status.worktrees.map((w) => w.path + '\0' + w.branch)].join('\n')
        : '',
    [status],
  )
  const lazy = useRepoRefs(wanted, changeKey)
  const nameHit = (r: Repo) =>
    !needle || [r, ...kidsOf(r)].some((x) => x.path.toLowerCase().includes(needle) || !!x.group?.toLowerCase().includes(needle))
  const branchHit = (names: string[] | undefined) => !!names?.some((n) => n.toLowerCase().includes(needle))
  // The search box finds a repository by name or path, and by a branch in the repositories whose branches are read.
  const repos = roots.filter(
    (r) =>
      nameHit(r) ||
      (r.id === liveId ? branchHit(status?.branches.map((b) => b.name)) : branchHit(lazy.data[r.id]?.refs?.branches.map((b) => b.name))),
  )
  // With groups, starred and grouped repositories get foldable sections; otherwise one flat list.
  const sections = groupSections(repos, '')
  const grouped = sections.some((x) => x.key.startsWith('g:'))
  // Double-clicking a branch of a repository that is not open opens that repository, then checks the branch out
  // once its status has been read: the check for uncommitted changes needs it. Leaving the repository drops the request.
  const [pending, setPending] = useState<{ id: string; name: string }>()
  const arrived = useRef(false)
  useEffect(() => {
    if (!pending) {
      arrived.current = false
      return
    }
    if (state.active !== pending.id) {
      if (arrived.current) setPending(undefined)
      return
    }
    arrived.current = true
    if (!status) return
    setPending(undefined)
    if (status.branches.some((b) => !b.remote && b.name === pending.name) && (status.detached || status.branch !== pending.name))
      switchBranch(prompt, write, status, pending.name)
  }, [pending, state.active, status])
  const remotes = status?.remotes ?? []
  const allLocal = status?.branches.filter((b) => !b.remote) ?? []
  // The search box filters branches by name too, so one box finds a repository or a branch.
  const liveAll = !!liveRoot && nameHit(liveRoot)
  const shown = (b: Status['branches'][number]) => !needle || liveAll || b.name.toLowerCase().includes(needle)
  const local = allLocal.filter(shown)
  const { byRemote, unmatched } = groupRemoteBranches(
    remotes.map((r) => r.name),
    status?.branches.filter((b) => b.remote && shown(b)) ?? [],
  )
  const [expanded, setExpanded] = useState<string[]>([])
  const worktrees = status?.worktrees ?? []
  const repoPath = openEntry?.path ?? ''
  const openWorktree = (path: string) => current && manage({ op: 'openWorktree', id: current, path })
  const newWorktree = (branch?: string, from?: string) =>
    status && worktreePrompt(prompt, write, openWorktree, status, repoPath, branch, from)
  /** Actions on the open repository itself: sync with its remotes, and start a branch, a worktree or a remote. */
  function liveRepoItems(s: Status): Options {
    const sync: Options = []
    const names = s.remotes.slice(0, 3).map((x) => x.name)
    const own = s.upstream ? s.remotes.find((x) => s.upstream.startsWith(x.name + '/'))?.name : undefined
    const target = own ?? (names.includes('origin') ? 'origin' : names[0])
    for (const n of names)
      sync.push([names.length > 1 ? lbl('Fetch {remote}', { remote: n }) : 'Fetch', () => write({ op: 'fetch', remote: n })])
    if (target && !s.detached) {
      const many = names.length > 1
      sync.push([many ? lbl('Pull {remote}', { remote: target }) : 'Pull', () => write({ op: 'pull', remote: target })])
      sync.push([many ? lbl('Push {remote}', { remote: target }) : 'Push', () => write({ op: 'push', remote: target })])
    }
    return [
      ...submenu('同步', sync),
      ...submenu('新建', newItems(s)),
    ]
  }
  /** What can be added to the open repository; its sections only show once they hold something. */
  function newItems(s: Status): Options {
    return [
      ['新建分支…', () => branchPrompt(prompt, write, s.branches.filter((b) => !b.remote).map((b) => b.name))],
      ['新建工作树…', () => newWorktree()],
      ['添加远程…', () => remotePrompt(prompt, write, s.remotes.map((x) => x.name))],
    ]
  }
  // Every branch row drawn during this render, top to bottom: the range a Shift-click covers.
  const rows: string[] = []
  // Selected branches that still exist; a branch deleted or renamed by a refresh drops out.
  const liveKeys = status ? selection.filter((k) => status.branches.some((b) => branchKey(b) === k)) : []
  /** The selected branches in list order. Called from handlers, so `rows` is complete by then. */
  const chosenBranches = (): Status['branches'] => {
    if (!status) return []
    const at = (k: string) => (rows.includes(k) ? rows.indexOf(k) : Infinity)
    return liveKeys
      .slice()
      .sort((a, b) => (at(a) === at(b) ? 0 : at(a) < at(b) ? -1 : 1))
      .map((k) => status.branches.find((b) => branchKey(b) === k)!)
  }
  function selectRow(key: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
    if (e.shiftKey && anchor && rows.includes(anchor) && rows.includes(key)) {
      const [from, to] = [rows.indexOf(anchor), rows.indexOf(key)]
      setSelection(rows.slice(Math.min(from, to), Math.max(from, to) + 1))
    } else if (e.ctrlKey || e.metaKey) {
      setSelection((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
      setAnchor(key)
    } else {
      setSelection([key])
      setAnchor(key)
    }
  }
  const refNames = (list: Status['branches']) => list.map((b) => b.name)
  function compareSelection(list: Status['branches']) {
    if (!status || !compare) return
    if (list.length > MAX_COMPARE)
      return notify({ message: '一次最多比较 {max} 个分支', vars: { max: MAX_COMPARE }, tone: 'error' })
    const here = status.detached || !status.branch ? 'HEAD' : status.branch
    const all = refNames(list)
    // Two branches compare directly, the first listed as the base. More: each one against the current branch.
    if (all.length === 2) compare([all[1]], all[0])
    else compare(all.filter((n) => n !== here), here)
  }
  function historySelection(list: Status['branches']) {
    if (list.length > MAX_BATCH)
      return notify({ message: '一次最多查看 {max} 个分支的历史', vars: { max: MAX_BATCH }, tone: 'error' })
    openHistory(refNames(list))
  }
  async function pushSelection(locals: Status['branches']) {
    if (!status) return
    if (!locals.length) return notify({ message: '所选分支里没有本地分支可以推送', tone: 'error' })
    if (locals.length > MAX_BATCH)
      return notify({ message: '一次最多推送 {max} 个分支', vars: { max: MAX_BATCH }, tone: 'error' })
    if (!remotes.length) return notify({ message: '尚未配置远程，无法推送', tone: 'error' })
    const plan = locals
      .map((b) => ({
        name: b.name,
        upstream: b.upstream,
        ahead: b.ahead,
        // The upstream's remote, else the first remote; a branch without upstream gets one on push.
        remote: remotes.find((r) => b.upstream.startsWith(r.name + '/'))?.name ?? remotes[0].name,
      }))
      // Nothing to send when the branch already matches its upstream.
      .filter((p) => !p.upstream || p.ahead > 0)
    if (!plan.length) return notify({ message: '所选分支都已与上游同步，无需推送' })
    prompt({
      title: '推送 {count} 个分支',
      vars: {
        count: plan.length,
        unset: '没有上游的分支会在推送时设置上游。',
        note: '每个分支推送时系统还会再确认一次。',
      },
      // Paragraphs are translated one by one; the placeholders below are filled with their own texts.
      hint: [
        plan.map((p) => `${p.name} → ${p.remote}`).join('\n'),
        ...(plan.some((p) => !p.upstream) ? ['{unset}'] : []),
        '{note}',
      ].join('\n\n'),
      fields: [],
      confirm: '推送',
      submit: async () => {
        let ok = 0,
          declined = 0
        for (const p of plan) if ((await write({ op: 'pushBranch', name: p.name, remote: p.remote }, undefined, () => declined++)) !== null) ok++
        const bad = plan.length - ok - declined
        // Cancelled at every question: there is nothing to report.
        if (ok || bad)
          notify({
            message: bad ? '推送：完成 {ok} 个，未完成 {bad} 个' : '推送：完成 {ok} 个',
            vars: { ok, bad },
            tone: bad ? 'error' : undefined,
          })
      },
    })
  }
  function mergeSelection(list: Status['branches']) {
    if (!status) return
    if (status.detached || !status.branch) return notify({ message: '请先切换到一个分支再合并', tone: 'error' })
    if (list.length > MAX_BATCH)
      return notify({ message: '一次最多合并 {max} 个分支', vars: { max: MAX_BATCH }, tone: 'error' })
    const here = status.branch
    // The current branch is not merged into itself; a remote branch of the same name is a different ref.
    const todo = list.filter((b) => b.remote || b.name !== here).map((b) => b.name)
    if (!todo.length) return notify({ message: '所选分支只有 {branch} 自己', vars: { branch: here }, tone: 'error' })
    // One branch after another, each with its own choice of commits; the owner runs them in order.
    merge(todo)
  }
  async function deleteSelection(locals: Status['branches']) {
    if (!locals.length)
      return notify({ message: '所选分支里没有本地分支（远程分支请逐个删除）', tone: 'error' })
    if (locals.length > MAX_BATCH)
      return notify({ message: '一次最多删除 {max} 个分支', vars: { max: MAX_BATCH }, tone: 'error' })
    const r = await write({ op: 'deleteBranches', names: refNames(locals) })
    if (typeof r === 'string') notify({ message: r })
  }
  /** Actions for two or more selected branches; each reads the selection when it runs. */
  function selectionOptions(): Options {
    if (!status) return []
    const run = (f: (list: Status['branches']) => void) => () => f(chosenBranches())
    const here = status.detached || !status.branch ? undefined : status.branch
    return groupedMenu(
      [
        ['比较所选分支…', run(compareSelection)],
        ['查看所选分支的提交历史', run(historySelection)],
      ],
      [
        ['推送所选本地分支…', run((list) => void pushSelection(list.filter((b) => !b.remote)))],
        ...(here ? ([[lbl('合并所选到 {branch}…', { branch: here }), run(mergeSelection)]] as Options) : []),
      ],
      [
        ['复制分支名', run((list) => copy(refNames(list).join('\n')))],
        ['取消选择', () => setSelection([])],
      ],
      [['删除所选本地分支…', run((list) => void deleteSelection(list.filter((b) => !b.remote))), 'danger']],
    )
  }
  /**
   * Long branch lists show the first 300 (plus the current branch) until asked for all, so a
   * repository with thousands of branches stays quick to draw and scroll.
   */
  function branches(list: Status['branches'], prefix = '') {
    const key = prefix || (list[0]?.remote ? 'remote' : 'local')
    if (list.length <= BRANCH_LIMIT || expanded.includes(key)) return branchRows(list, prefix)
    const first = list.slice(0, BRANCH_LIMIT)
    const head = list.find((b) => !b.remote && !status?.detached && b.name === status?.branch)
    if (head && !first.includes(head)) first.unshift(head)
    return [
      ...branchRows(first, prefix),
      <div key={'more' + key} className="hint hint-action">
        <span>
          <T vars={{ count: list.length - first.length }}>{'还有 {count} 个分支没有列出，可以用上方搜索框查找。'}</T>
        </span>
        <button className="secondary" onClick={() => setExpanded((e) => [...e, key])}>
          <T vars={{ count: list.length }}>{'显示全部 {count} 个'}</T>
        </button>
      </div>,
    ]
  }
  function branchRows(list: Status['branches'], prefix = ''): ReactNode[] {
    const row = (
      b: (typeof list)[number],
      nested: boolean,
    ) => {
      if (!status) return null
      const { name, remote, ahead, behind, merged, gone } = b
      const active = !remote && !status.detached && status.branch === name
      const key = branchKey(b)
      rows.push(key)
      const selected = liveKeys.includes(key)
      // Right-clicking a row inside a multi-selection acts on the whole selection.
      const shownItems = selected && liveKeys.length > 1 ? selectionOptions() : undefined
      const { items, change, elsewhere, here, away, local } = branchMenu(side, status, b, { compare, merge, openHistory, openWorktree, newWorktree })
      const label = name.slice(prefix.length)
      const shown = nested ? label.slice(label.indexOf('/') + 1) : label
      return (
        <div
          key={key}
          className={'tree ' + (selected ? 'picked' : '') + (nested ? ' in-folder' : '')}
          data-merged={(!remote && !active && merged) || undefined}
          onContextMenu={(e) => popup(menuAt(e, shownItems ?? items))}
          {...(!remote && commitDrop(name))}
        >
          <button
            className={active ? 'active' : ''}
            aria-current={active || undefined}
            {...tip(branchTip(
              t,
              b,
              !remote && !active && merged ? t('已合并到当前分支，可以清理') : '',
              active
                ? t('当前分支')
                : elsewhere
                  ? t('已在工作树 {path} 中检出，双击打开', { path: elsewhere.path })
                  : here
                    ? t('本地分支 {local} 正在跟踪它', { local: local!.name })
                    : away
                      ? t('跟踪它的本地分支 {local} 已在工作树 {path} 中检出，双击打开', {
                          local: local!.name,
                          path: away.path,
                        })
                      : local
                        ? t('双击切换到跟踪它的本地分支 {local}', { local: local.name })
                        : t(remote ? '双击创建跟踪分支' : '双击切换'),
            ))}
            aria-pressed={selected || undefined}
            onClick={(e) => selectRow(key, e)}
            onDoubleClick={() => !active && !here && change()}
            onKeyDown={(e) => {
              // Space and Ctrl/⌘+Enter add or remove the row from the selection, as a Ctrl-click does.
              if (e.key === ' ' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                e.preventDefault()
                selectRow(key, { shiftKey: false, ctrlKey: true, metaKey: false })
              } else if (e.key === 'Enter' && !active && !here) {
                e.preventDefault()
                change()
              }
            }}
          >
            {active ? <IconCheck /> : elsewhere ? <IconFolderTree aria-label={t('在其他工作树中检出')} /> : <IconBranch />}
            <MiddleText text={shown} />
            <Track ahead={ahead} behind={behind} gone={gone} />
            <BranchPulse name={name} remote={remote} />
          </button>
          <RowMenu title="分支操作" label="{name} 分支操作" name={name} items={shownItems ?? items} popup={popup} />
        </div>
      )
    }
    return folderRows(list, prefix, row)
  }
  const plus = (title: string, run: () => void) => (
    <button
      {...tip(t(title))}
      aria-label={t(title)}
      onClick={(e) => {
        e.preventDefault()
        run()
      }}
    >
      <IconPlus />
    </button>
  )
  // Branches checked out in any worktree can't be deleted, so they are never offered.
  const checkedOut = new Set(worktrees.map((w) => w.branch).filter(Boolean))
  const mergedNames = allLocal
    .filter((b) => b.merged && (status?.detached || b.name !== status?.branch) && !checkedOut.has(b.name))
    .map((b) => b.name)
  /** The open repository's sections: full status, every action of the former flat sidebar. */
  const liveSections = (rid: string) =>
    status ? (
        <BranchBeats id={current!} refs={status}>
          <Group
            nested id={'local:' + rid} name="本地分支"
            count={allLocal.length}
            empty={!local.length}
            extra={
              <>
                {!!mergedNames.length && (
                  <button
                    {...tip(t('清理已合并的分支（{count}）', { count: mergedNames.length }))}
                    aria-label={t('清理已合并的分支')}
                    onClick={(e) => {
                      e.preventDefault()
                      prompt({
                        title: '清理已合并的分支',
                        vars: { branch: status.branch, names: mergedNames.join('、'), count: mergedNames.length },
                        hint: '以下分支已合并到 {branch}，将用安全的 -d 删除（未合并的不会被删）：\n{names}',
                        fields: [],
                        confirm: '删除 {count} 个分支',
                        danger: true,
                        submit: () => write({ op: 'pruneMerged', names: mergedNames }),
                      })
                    }}
                  >
                    <IconBrush />
                  </button>
                )}
                {plus('新建分支', () =>
                  branchPrompt(
                    prompt,
                    write,
                    allLocal.map((b) => b.name),
                  ),
                )}
              </>
            }
          >
            {branches(local)}
          </Group>
          <Group
            nested id={'worktrees:' + rid} name="工作树"
            count={worktrees.length}
            empty={worktrees.length < 2}
            extra={
              <>
                {worktrees.some((w) => w.prunable) && (
                  <button
                    {...tip(t('清理目录已删除的工作树记录'))}
                    aria-label={t('清理工作树记录')}
                    onClick={(e) => {
                      e.preventDefault()
                      void write({ op: 'worktreePrune' })
                    }}
                  >
                    <IconBrush />
                  </button>
                )}
                {plus('新建工作树', () => newWorktree())}
              </>
            }
          >
            {worktrees.map((w) => {
              const open = () => openWorktree(w.path)
              return (
                <WorktreeRow key={w.path} w={w} current={w.current} open={open} popup={popup} items={worktreeMenu(side, w, { open: w.current ? undefined : open })} />
              )
            })}
          </Group>
          <RemotesSection
            side={side}
            rid={rid}
            remotes={remotes.map((r) => {
              const tracked = byRemote.get(r.name) ?? []
              return { ...r, count: tracked.length, rows: branches(tracked, r.name + '/') }
            })}
            rest={branches(unmatched)}
            extra={plus('添加远程仓库', () => remotePrompt(prompt, write, remotes.map((r) => r.name)))}
          />
          <TagsSection side={side} rid={rid} status={status} tagRemotes={tagRemotes} revealCommit={revealCommit} />
          <StashSection side={side} rid={rid} stashes={status.stashes} view={viewStash} />
        </BranchBeats>
    ) : (
      <SkeletonRows rows={5} height={24} />
    )

  /** Opens a repository, and with `branch` checks that local branch out in it once it is open. */
  async function enter(r: Repo, branch?: string) {
    const next = await manage({ op: 'visit', id: r.id })
    if (branch && next?.active === r.id) setPending({ id: r.id, name: branch })
  }
  /** One repository of the tree: a fold toggle, the repository row, and below it, when open, its sections. */
  const repoRow = (r: Repo, nested: boolean) => {
    const open = isOpen(r.id)
    const gone = state.missing.includes(r.id)
    return (
      <div key={r.id} className="repo-node" data-node data-live={r.id === liveId || undefined}>
        <div className={'repo-row' + (nested ? ' in-folder' : '')} data-open={open || undefined}>
          <button
            className="repo-toggle"
            // A search holds the open repository open: the left arrow then steps out instead of folding it.
            data-fold={r.id === liveId && needle ? undefined : true}
            aria-expanded={open}
            {...tip(t(open ? '折叠 {name}' : '展开 {name}', { name: r.name }))}
            aria-label={t(open ? '折叠 {name}' : '展开 {name}', { name: r.name })}
            onClick={() => setOpen(r.id, !open)}
          >
            <IconChevronDown aria-hidden="true" />
          </button>
          <div
            className={'tree ' + (current === r.id ? 'chosen' : '')}
            onContextMenu={(e) => popup(menuAt(e, repoItems(r)))}
          >
            <button
              data-head
              aria-current={current === r.id || undefined}
              {...tip([
                r.path,
                r.worktreeOf && t('工作树，属于 {path}', { path: r.worktreeOf }),
                gone ? t('目录已移动或删除，可在菜单中重新定位') : t('双击打开所在目录'),
              ]
                .filter(Boolean)
                .join('\n'))}
              onClick={() => {
                if (current !== r.id) manage({ op: 'visit', id: r.id })
              }}
              onDoubleClick={() => manage({ op: 'open', id: r.id })}
            >
              {r.star ? <IconStar className="star" fill="currentColor" /> : r.worktreeOf ? <IconFolderTree /> : <IconRepo />}
              <span>{r.name}</span>
              {gone && <IconWarn className="repo-missing" aria-label={t('目录已移动或删除')} />}
            </button>
            <RowMenu title="仓库操作" label="{name} 仓库操作" name={r.name} items={repoItems(r)} popup={popup} />
          </div>
        </div>
        {open && (
          <div className="repo-body">
            {gone ? (
              <div className="hint">
                <T>目录已移动或删除，可在菜单中重新定位</T>
              </div>
            ) : r.id === liveId ? (
              liveSections(r.id)
            ) : (
              <ClosedRepo side={side} repo={r} info={lazy.data[r.id]} reload={() => lazy.reload(r.id)} needle={nameHit(r) ? '' : needle} enter={(branch) => void enter(r, branch)} />
            )}
          </div>
        )}
      </div>
    )
  }
  const boxRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const markRef = useRef<HTMLSpanElement>(null)
  useSharedIndicator(boxRef, markRef, '.tree.chosen')
  useEffect(() => scrollEdges(boxRef.current), [])
  return (
    <aside
      className="sidebar"
      data-tip-side="right"
      aria-label={t('仓库导航')}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && liveKeys.length) setSelection([])
      }}
    >
      <div className="search">
        <IconSearch />
        <input
          ref={searchRef}
          type="search"
          aria-label={t('搜索仓库和分支')}
          placeholder={tp('搜索仓库和分支')}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            boxRef.current?.scrollTo({ top: 0 })
          }}
        />
        <kbd className="search-kbd" aria-hidden="true" {...tip(t('命令面板 ({keys})', { keys: keyLabel('palette') }))}>
          {keyLabel('palette')}
        </kbd>
      </div>
      {liveKeys.length > 1 && (
        <div className="sel-bar" role="toolbar" aria-label={t('已选 {count} 个分支', { count: liveKeys.length })}>
          <strong>
            <T vars={{ count: liveKeys.length }}>{'已选 {count} 个'}</T>
          </strong>
          <button onClick={() => compareSelection(chosenBranches())}>
            <T>比较</T>
          </button>
          <button onClick={() => historySelection(chosenBranches())}>
            <T>历史</T>
          </button>
          <button onClick={() => void pushSelection(chosenBranches().filter((b) => !b.remote))}>
            <T>推送</T>
          </button>
          {status && !status.detached && status.branch && (
            <button onClick={() => mergeSelection(chosenBranches())}>
              <T>合并</T>
            </button>
          )}
          <button className="danger" onClick={() => void deleteSelection(chosenBranches().filter((b) => !b.remote))}>
            <T>删除</T>
          </button>
          <button onClick={() => copy(refNames(chosenBranches()).join('\n'))}>
            <T>复制名称</T>
          </button>
          <button className="sel-clear" aria-label={t('清空选择')} {...tip(t('清空选择（Esc）'))} onClick={() => setSelection([])}>
            <IconClose />
          </button>
        </div>
      )}
      <div className="side-scroll" ref={boxRef} data-edges data-tree>
      <Group
        name="仓库"
        count={roots.length}
        extra={
          <button
            {...tip(t('添加'))}
            aria-label={t('添加仓库、分支、工作树或远程')}
            onClick={(e) => {
              e.preventDefault()
              popup(menuAt(e, status ? groupedMenu(add, newItems(status)) : add))
            }}
          >
            <IconPlus />
          </button>
        }
      >
        <span className="shared-indicator tree-indicator" ref={markRef} aria-hidden="true" />
        {grouped
          ? sections.map((sec) => (
              <details
                key={sec.key}
                className="folder repo-group"
                open={!!needle || !folded.includes(sec.key)}
                onToggle={(e) => {
                  if (needle) return
                  const open = e.currentTarget.open
                  setFolded((prev) => {
                    const next = open ? prev.filter((k) => k !== sec.key) : [...new Set([...prev, sec.key])]
                    writeStored('repo-groups-folded', next)
                    return next
                  })
                }}
              >
                <summary>
                  <IconChevronDown aria-hidden="true" />
                  {sec.key === 'star' ? <IconStar aria-hidden="true" /> : <IconFolder aria-hidden="true" />}
                  <span>
                    <T>{sec.title}</T>
                  </span>
                  <small>{sec.repos.length}</small>
                </summary>
                {sec.repos.map((r) => repoRow(r, true))}
              </details>
            ))
          : sections.flatMap((sec) => sec.repos).map((r) => repoRow(r, false))}
        {!repos.length && (
          <div className="hint">
            <T>{query ? '未匹配到仓库' : '暂无仓库'}</T>
            {!!query && <ClearButton field={searchRef} clear={() => search('')} />}
          </div>
        )}
      </Group>
      </div>
      {stash && status && stashView(stash, () => viewStash(undefined))}
    </aside>
  )
}
