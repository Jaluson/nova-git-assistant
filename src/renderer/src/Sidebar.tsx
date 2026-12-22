import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { sidebarDropProps } from './history/active'
import {
  Archive,
  Brush,
  Check,
  ChevronDown,
  Ellipsis,
  Folder,
  FolderGit2,
  Funnel,
  FolderTree,
  GitBranch,
  Lock,
  Globe,
  Plus,
  Search,
  Star,
  Tag,
  TriangleAlert,
  X,
} from 'lucide-react'
import { Group, MiddleText, grouped as groupedMenu, lbl, menuAt, submenu, type Options, type Form, type Notice, type Popup } from './components'
import { T, useTx, useTxPrimary } from './i18n'
import { useSharedIndicator } from './indicator'
import { SPRING_VARS } from './motion'
import { branchFolders, fullTime, groupRemoteBranches } from './format'
import { Ago } from './Ago'
import { StashView, type Stash } from './StashView'
import { nameError } from '../../shared/names'
import { keyLabel } from './shortcuts'
import { groupSections } from './repoList'
import { useRepoRefs } from './repoRefs'
import { groupPrompt } from './Overview'
import { readStored, writeStored } from './persist'
import type { Action, Command, Refs, Repo, State, Status, Worktree } from '../../shared/ipc'
import { remoteTarget } from './branchTarget'
import { tagActions } from './tagActions'
import { remoteStates, remoteStateText, tagSync, type TagRemotes } from './useTagRemotes'
/** Same folder, ignoring the separator, a trailing separator and (on Windows paths) case. */
function samePath(a: string, b: string) {
  const norm = (p: string) => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return /^[a-z]:/i.test(s) ? s.toLowerCase() : s
  }
  return norm(a) === norm(b)
}
const BRANCH_LIMIT = 300
export const urlHint = '使用 HTTPS、SSH 或本地路径，不要在地址中填写密码或 Token。'
type Props = {
  state: State
  status?: Status
  manage: (a: Action) => Promise<State | undefined> | void
  /** Runs a Git command in the open repository, or in the repository `rid` when given. */
  write: (c: Command, rid?: string) => Promise<string | null> | void
  popup: (p: Popup) => void
  prompt: (f: Form) => void
  add: Options
  copy: (text: string) => void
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
}
/** Most branches one comparison or one batch action takes; more is refused with a message. */
const MAX_COMPARE = 20
const MAX_BATCH = 50
export function branchPrompt(prompt: (f: Form) => void, write: (c: Command) => void, existing: string[] = []) {
  prompt({
    title: '新建并切换分支',
    fields: [
      {
        label: '分支名称',
        hint: '从当前提交创建，并立即切换过去。',
        validate: (v) => nameError(v) || (existing.includes(v) ? '已有同名分支' : ''),
      },
    ],
    confirm: '创建',
    submit: ([name]) => write({ op: 'create', name }),
  })
}
/** The last part of a file system path, with either separator. */
const leaf = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path
/** A folder next to `beside`, named after it and the branch: D:\code\app → D:\code\app-fix-login. */
export function worktreePath(beside: string, branch: string) {
  const sep = beside.includes('\\') ? '\\' : '/'
  const trimmed = beside.replace(/[\\/]+$/, '')
  const parent = trimmed.slice(0, Math.max(trimmed.lastIndexOf(sep), 0)) || sep
  return (parent.endsWith(sep) ? parent : parent + sep) + leaf(trimmed) + '-' + branch.replace(/[\\/:*?"<>|\s]+/g, '-')
}
/**
 * Asks where to check out a branch in a new worktree. A name that is an existing local branch
 * checks it out; any other name starts a new branch at `from` (default: the current commit).
 */
export function worktreePrompt(
  prompt: (f: Form) => void,
  write: (c: Command) => Promise<string | null> | void,
  open: (path: string) => void,
  status: Status,
  repoPath: string,
  branch = '',
  from?: string,
) {
  const local = new Set(status.branches.filter((b) => !b.remote).map((b) => b.name))
  const taken = new Map(status.worktrees.filter((w) => w.branch).map((w) => [w.branch, w.path]))
  const beside = status.worktrees.find((w) => w.main)?.path ?? repoPath
  const go = async ([name, path]: string[], opening: boolean) => {
    const create = !local.has(name)
    const r = await write({ op: 'worktreeAdd', path, branch: name, create, ...(create && from && { from }) })
    if (typeof r === 'string' && opening) open(path)
  }
  prompt({
    title: '新建工作树',
    hint: from
      ? '工作树是同一个仓库的另一个目录，可以同时检出另一个分支，两边各自修改和提交，不用来回切换或储藏。新分支会从 {from} 创建并跟踪它。'
      : '工作树是同一个仓库的另一个目录，可以同时检出另一个分支，两边各自修改和提交，不用来回切换或储藏。填已有的本地分支会直接检出它，填新名字会从当前提交创建分支。',
    vars: { from: from ?? '' },
    fields: [
      {
        label: '分支',
        validate: (v) =>
          nameError(v) || (taken.has(v) ? '这个分支已在另一个工作树中检出，一个分支只能在一个工作树里' : ''),
      },
      {
        label: '位置',
        hint: '一个不存在或空的文件夹，放在仓库目录之外。',
        validate: (v) => (/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(v.trim()) ? '' : '请填写完整路径'),
      },
    ],
    initial: [branch, worktreePath(beside, branch || 'worktree')],
    follow: { from: 0, to: 1, value: (name) => worktreePath(beside, name || 'worktree') },
    alternative: { label: '只创建', submit: (values) => void go(values, false) },
    confirm: '创建并打开',
    submit: (values) => void go(values, true),
  })
}
/**
 * Switches branch (or creates a tracking branch for a remote one). With uncommitted changes to
 * tracked files it asks first: carry them along (Git refuses if a file would be overwritten),
 * or stash everything and switch with a clean tree.
 */
export function switchBranch(
  prompt: (f: Form) => void,
  write: (c: Command) => void,
  status: Status,
  name: string,
  remote = false,
  as?: string,
) {
  const op = remote ? 'track' : 'switch'
  const changed = status.changes.filter((c) => c.x !== '?' || c.y !== '?')
  if (!changed.length) return write({ op, name, ...(as && { as }) })
  prompt({
    title: remote ? '检出 {name}' : '切换到 {name}',
    vars: { name, count: changed.length },
    hint:
      '当前有 {count} 个文件的改动还没提交。带着改动切换时，不冲突的改动会跟到新分支上；如果会覆盖文件，Git 会拒绝切换。储藏后切换会把所有改动（包括未跟踪文件）存进储藏列表，之后可以随时恢复。',
    fields: [],
    alternative: { label: '储藏后切换', submit: () => write({ op, name, stash: true, ...(as && { as }) }) },
    confirm: '带着改动切换',
    submit: () => write({ op, name, ...(as && { as }) }),
  })
}
export function remotePrompt(prompt: (f: Form) => void, write: (c: Command) => void, existing: string[] = []) {
  prompt({
    title: '添加远程仓库',
    hint: urlHint,
    fields: [{ label: '名称', validate: (v) => nameError(v) || (existing.includes(v) ? '已有同名远程' : '') }, '地址'],
    // The first remote is usually origin; with origin taken, upstream is the usual second.
    initial: [['origin', 'upstream'].find((n) => !existing.includes(n)) ?? ''],
    confirm: '添加',
    submit: ([name, url]) => write({ op: 'addRemote', name, url }),
  })
}
export default function Sidebar({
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
}: Props) {
  const [query, search] = useState('')
  const t = useTx()
  const tp = useTxPrimary()
  const needle = query.trim().toLowerCase()
  // Branch rows chosen with Ctrl/⌘ or Shift; keys are 'l' + name (local) or 'r' + name (remote).
  const [selection, setSelection] = useState<string[]>([])
  const [anchor, setAnchor] = useState('')
  const [stash, viewStash] = useState<Stash>()
  const [onlyUnpushed, filterUnpushed] = useState(false)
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
  // Nodes folded open, remembered across sessions. The node holding the open repository opens by itself.
  const [openIds, setOpenIds] = useState<string[]>(() => {
    const saved = readStored('repo-tree-open', [] as string[])
    return liveId && !saved.includes(liveId) ? [...saved, liveId] : saved
  })
  const setOpen = (id: string, open: boolean) =>
    setOpenIds((prev) => {
      if (prev.includes(id) === open) return prev
      const next = open ? [...prev, id] : prev.filter((k) => k !== id)
      writeStored('repo-tree-open', next)
      return next
    })
  useEffect(() => {
    if (liveId) setOpen(liveId, true)
  }, [liveId])
  const isOpen = (id: string) => openIds.includes(id) || (!!needle && id === liveId)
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
  // Which tags some remote lacks, as of the last check; the filter only applies while there is one.
  const { unpushed } = tagRemotes
  const filtering = onlyUnpushed && !!unpushed
  const shownTags = (status?.tags ?? []).filter((x) => !filtering || unpushed.has(x.name))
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
  const repoPath = state.repos.find((r) => r.id === current)?.path ?? ''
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
      ...submenu('新建', [
        ['新建分支…', () => branchPrompt(prompt, write, s.branches.filter((b) => !b.remote).map((b) => b.name))],
        ['新建工作树…', () => newWorktree()],
        ['添加远程…', () => remotePrompt(prompt, write, s.remotes.map((x) => x.name))],
      ]),
    ]
  }
  /**
   * Menu of one worktree. `rid` runs the commands in a repository other than the open one, and `reload` reads that
   * repository's tree again afterwards. `open` is absent for the worktree already open.
   */
  function worktreeOptions(w: Worktree, o: { open?: () => void; rid?: string; reload?: () => void }): Options {
    const entry = state.repos.find((r) => samePath(r.path, w.path))
    const view: Options = []
    const manageTree: Options = []
    const copies: Options = [['复制路径', () => copy(w.path)]]
    const remove: Options = []
    const run = (c: Command) => write(c, o.rid)
    // After a command changed a worktree's folder, its entry in the repository list no longer points at it.
    const settle = async (c: Command, forget = false) => {
      const r = await run(c)
      if (typeof r !== 'string') return
      if (forget && entry) manage({ op: 'forget', id: entry.id })
      o.reload?.()
    }
    const absolute = (v: string) => (/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(v.trim()) ? '' : '请填写完整路径')
    if (o.open && !w.prunable && !w.bare) view.push(['打开', o.open])
    if (!w.prunable && !w.bare) view.push(['在资源管理器中显示', () => manage({ op: 'revealWorktree', id: o.rid ?? current, path: w.path })])
    if (w.branch) copies.push(['复制分支名', () => copy(w.branch)])
    const menu = () => groupedMenu(view, manageTree, copies, remove)
    if (w.main || w.bare) return menu()
    if (w.prunable) {
      manageTree.push([
        '重新定位…',
        () =>
          prompt({
            title: '重新定位工作树',
            hint: '这个工作树的文件夹找不到了。如果它被手动移到了别处，填写新的完整路径，Git 会重新连上它。',
            fields: [{ label: '新位置', validate: absolute }],
            initial: [w.path],
            confirm: '重新定位',
            submit: ([path]) => void settle({ op: 'worktreeRepair', path: path.trim() }),
          }),
      ])
      manageTree.push(['清理已删除的工作树记录', () => void settle({ op: 'worktreePrune' })])
      return menu()
    }
    if (w.locked) manageTree.push(['解除锁定', () => void settle({ op: 'worktreeUnlock', path: w.path })])
    else
      manageTree.push([
        '锁定…',
        () =>
          prompt({
            title: '锁定工作树',
            vars: { name: leaf(w.path) },
            hint: '锁定后 {name} 不会被清理或删除，适合放在移动硬盘等有时不在的位置上。',
            fields: [{ label: '原因', optional: true }],
            confirm: '锁定',
            submit: ([reason]) => void settle({ op: 'worktreeLock', path: w.path, ...(reason.trim() && { reason: reason.trim() }) }),
          }),
      ])
    if (!w.current && !w.locked) {
      manageTree.push([
        '移动…',
        () =>
          prompt({
            title: '移动工作树',
            vars: { name: leaf(w.path) },
            hint: '把 {name} 的文件夹移到新位置：一个不存在或空的文件夹，放在仓库目录之外。',
            fields: [{ label: '新位置', validate: absolute }],
            initial: [w.path],
            confirm: '移动',
            submit: ([to]) => void settle({ op: 'worktreeMove', path: w.path, to: to.trim() }, true),
          }),
      ])
      // Its folder is gone afterwards, so its entry in the repository list goes too.
      remove.push(['删除工作树…', () => void settle({ op: 'worktreeRemove', path: w.path }, true), 'danger'])
    }
    return menu()
  }
  // Every branch row drawn during this render, top to bottom: the range a Shift-click covers.
  const rows: string[] = []
  const keyOf = (b: Status['branches'][number]) => (b.remote ? 'r' : 'l') + b.name
  // Selected branches that still exist; a branch deleted or renamed by a refresh drops out.
  const liveKeys = status ? selection.filter((k) => status.branches.some((b) => keyOf(b) === k)) : []
  /** The selected branches in list order. Called from handlers, so `rows` is complete by then. */
  const chosenBranches = (): Status['branches'] => {
    if (!status) return []
    const at = (k: string) => (rows.includes(k) ? rows.indexOf(k) : Infinity)
    return liveKeys
      .slice()
      .sort((a, b) => (at(a) === at(b) ? 0 : at(a) < at(b) ? -1 : 1))
      .map((k) => status.branches.find((b) => keyOf(b) === k)!)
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
        let unfinished = 0
        for (const p of plan) if ((await write({ op: 'pushBranch', name: p.name, remote: p.remote })) === null) unfinished++
        notify({
          message: unfinished ? '推送：完成 {ok} 个，未完成 {bad} 个' : '推送：完成 {ok} 个',
          vars: { ok: plan.length - unfinished, bad: unfinished },
          tone: unfinished ? 'error' : undefined,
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
      { name, remote, upstream, ahead, behind, date, merged, gone, subject, author }: (typeof list)[number],
      nested: boolean,
    ) => {
      if (!status) return null
      const active = !remote && !status.detached && status.branch === name
      const key = (remote ? 'r' : 'l') + name
      rows.push(key)
      const selected = liveKeys.includes(key)
      // Right-clicking a row inside a multi-selection acts on the whole selection.
      const shownItems = selected && liveKeys.length > 1 ? selectionOptions() : undefined
      // A branch checked out in another worktree can't be switched to here; open that worktree instead.
      const elsewhere = remote ? undefined : worktrees.find((w) => !w.current && w.branch === name)
      // A remote branch that a local branch already tracks switches to that local branch.
      // That local branch may be checked out in another worktree: open that worktree instead.
      const { local, here, away } = remote
        ? remoteTarget(status, name)
        : { local: undefined, here: false, away: undefined }
      // Its short name is taken by a local branch that tracks something else: ask for another name.
      const owner = remote ? remotes.find((r) => name.startsWith(r.name + '/'))?.name : undefined
      const short = owner ? name.slice(owner.length + 1) : name
      const taken = remote && !local && status.branches.some((b) => !b.remote && b.name === short)
      const change = () =>
        elsewhere || away
          ? openWorktree((elsewhere ?? away)!.path)
          : taken
            ? prompt({
                title: '检出 {name}',
                vars: { name, short, owner: owner ?? '' },
                hint: '本地已有分支 {short}，但它没有跟踪 {name}。为新的本地分支换一个名称：',
                fields: [
                  {
                    label: '本地分支名',
                    validate: (v) =>
                      nameError(v) || (status.branches.some((b) => !b.remote && b.name === v) ? '已有同名分支' : ''),
                  },
                ],
                initial: [`${owner}-${short}`],
                confirm: '检出',
                submit: ([as]) => switchBranch(prompt, write, status, name, true, as),
              })
            : switchBranch(prompt, write, status, name, remote)
      const use: Options = []
      const create: Options = []
      const sync: Options = []
      const edit: Options = []
      const remove: Options = []
      if (elsewhere) use.push([lbl('打开工作树 {leaf}', { leaf: leaf(elsewhere.path) }), change])
      else if (!active) {
        if (!here)
          use.push([
            away
              ? lbl('打开工作树 {leaf}（{local}）', { leaf: leaf(away.path), local: local!.name })
              : local
                ? lbl('切换到本地分支 {local}', { local: local.name })
                : taken
                  ? '换个名称检出…'
                  : remote
                    ? '创建跟踪分支并切换'
                    : '切换到此分支',
            change,
          ])
        use.push([lbl('合并到 {branch}…', { branch: status.branch }), () => merge([name])])
      }
      if (!active && !here && !elsewhere)
        create.push([
          '在新工作树中检出…',
          () => {
            const own = remote ? remotes.find((r) => name.startsWith(r.name + '/'))?.name : undefined
            newWorktree(own ? name.slice(own.length + 1) : name, remote ? name : undefined)
          },
        ])
      if (!active && !status.detached && status.branch)
        use.push([lbl('将 {branch} 变基到此分支…', { branch: status.branch }), () => void write({ op: 'rebase', onto: name })])
      if (compare && !active)
        use.push([
          lbl('与 {ref} 比较', { ref: status.detached ? '当前提交' : status.branch }),
          () => compare([name]),
        ])
      create.unshift([
        lbl('基于 {name} 新建分支…', { name }),
        () =>
          prompt({
            title: '基于 {name} 新建分支',
            vars: { name },
            hint: '新分支从 {name} 开始，并立即切换过去。',
            fields: [
              {
                label: '分支名称',
                validate: (v) => nameError(v) || (status.branches.some((b) => !b.remote && b.name === v) ? '已有同名分支' : ''),
              },
            ],
            initial: [remote && !status.branches.some((b) => !b.remote && b.name === short) ? short : ''],
            confirm: '创建并切换',
            submit: ([created]) => void write({ op: 'create', name: created, from: name }),
          }),
      ])
      use.push(['查看提交历史', () => openHistory([name])])
      edit.push(['复制分支名', () => copy(name)])
      if (!remote) {
        const tracked = remotes.find((r) => upstream.startsWith(r.name + '/'))?.name
        const pushes: Options = []
        // Push to the upstream's remote, or to each remote when there is no upstream yet.
        for (const r of tracked ? [tracked] : remotes.slice(0, 3).map((x) => x.name))
          pushes.push([
            upstream ? lbl('推送到 {upstream}', { upstream }) : lbl('推送到 {remote}（设置上游）', { remote: r }),
            () => write({ op: 'pushBranch', name, remote: r }),
          ])
        sync.push(...submenu('推送', pushes))
        if (active && tracked) sync.push([lbl('拉取 {upstream}', { upstream }), () => write({ op: 'pull', remote: tracked })])
        if (tracked && ahead && behind)
          sync.push([
            lbl('强制推送到 {upstream}…', { upstream }),
            () =>
              prompt({
                title: '强制推送',
                vars: { name, upstream, ahead, behind },
                hint:
                  '{name} 与 {upstream} 已经分叉（领先 {ahead}，落后 {behind}）。强制推送会用本地的 {name} 覆盖远程，远程那 {behind} 个提交会从分支上消失。如果有人在你上次 Fetch 之后又推送过，Git 会拒绝，不会丢失他们的提交。',
                fields: [],
                confirm: '强制推送',
                submit: () => write({ op: 'pushBranch', name, remote: tracked, force: true }),
              }),
            'danger',
          ])
        edit.push([
          '重命名…',
          () =>
            prompt({
              title: '重命名分支',
              fields: [
                {
                  label: '新名称',
                  validate: (v) =>
                    nameError(v) ||
                    (v !== name && status.branches.some((b) => !b.remote && b.name === v) ? '已有同名分支' : ''),
                },
              ],
              initial: [name],
              confirm: '重命名',
              submit: ([next]) => write({ op: 'rename', name, next }),
            }),
        ])
        const remoteNames = new Set(status.branches.filter((b) => b.remote).map((b) => b.name))
        const tracking: Options = []
        tracking.push([
          upstream ? '更改上游…' : '设置上游…',
          () =>
            prompt({
              title: '设置 {name} 的上游',
              vars: { name },
              hint: '填写要跟踪的远程分支，例如 origin/main。它需要已经 Fetch 到本地。',
              fields: [
                {
                  label: '远程分支',
                  validate: (v) => nameError(v) || (remoteNames.has(v) ? '' : '没有这个远程分支，请先 Fetch'),
                },
              ],
              initial: [upstream || (remotes.map((x) => `${x.name}/${name}`).find((n) => remoteNames.has(n)) ?? '')],
              confirm: '设置',
              submit: ([to]) => void write({ op: 'setUpstream', name, upstream: to }),
            }),
        ])
        if (upstream) tracking.push(['取消上游', () => write({ op: 'unsetUpstream', name })])
        sync.push(...submenu('上游', tracking))
        if (!active && !elsewhere) remove.push(['删除分支…', () => write({ op: 'delete', name }), 'danger'])
      } else remove.push(['删除远程分支…', () => write({ op: 'deleteRemoteBranch', name }), 'danger'])
      const items = groupedMenu(use, create, sync, edit, remove)
      const label = name.slice(prefix.length)
      const shown = nested ? label.slice(label.indexOf('/') + 1) : label
      return (
        <div
          key={key}
          className={'tree ' + (selected ? 'picked' : '') + (nested ? ' in-folder' : '')}
          data-merged={(!remote && !active && merged) || undefined}
          onContextMenu={(e) => popup(menuAt(e, shownItems ?? items))}
          {...(!remote && sidebarDropProps(name))}
        >
          <button
            className={active ? 'active' : ''}
            aria-current={active || undefined}
            title={[
              name,
              subject ? `${subject}${author ? ` · ${author}` : ''}` : '',
              date ? t('最近提交 {date}', { date: fullTime(date) }) : '',
              gone ? t('上游分支已在远程删除') : '',
              !remote && !active && merged ? t('已合并到当前分支，可以清理') : '',
              upstream
                ? ahead || behind
                  ? t('上游 {upstream}（领先 {ahead}，落后 {behind}）', { upstream, ahead, behind })
                  : t('上游 {upstream}（已同步）', { upstream })
                : '',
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
            ]
              .filter(Boolean)
              .join('\n')}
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
            {active ? <Check /> : elsewhere ? <FolderTree aria-label={t('在其他工作树中检出')} /> : <GitBranch />}
            <MiddleText text={shown} />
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
          </button>
          <button
            title={t('分支操作')}
            aria-label={t('{name} 分支操作', { name })}
            onClick={(e) => popup(menuAt(e, shownItems ?? items))}
          >
            <Ellipsis />
          </button>
        </div>
      )
    }
    // Only group display names. Actions must always receive the original ref.
    if (list[0]?.remote && !prefix) return list.map((b) => row(b, false))
    const groups = branchFolders(list.map((branch) => ({ name: branch.name.slice(prefix.length), branch })))
    return groups.map(({ folder, items }): ReactNode =>
      folder ? (
        <details key={'f' + folder} className="folder" open>
          <summary>
            <ChevronDown aria-hidden="true" />
            <Folder aria-hidden="true" />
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
  const plus = (title: string, run: () => void) => (
    <button
      title={t(title)}
      aria-label={t(title)}
      onClick={(e) => {
        e.preventDefault()
        run()
      }}
    >
      <Plus />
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
        <>
          <Group
            nested id={'local:' + rid} name="本地分支"
            count={allLocal.length}
            extra={
              <>
                {!!mergedNames.length && (
                  <button
                    title={t('清理已合并的分支（{count}）', { count: mergedNames.length })}
                    aria-label={t('清理已合并的分支')}
                    onClick={(e) => {
                      e.preventDefault()
                      prompt({
                        title: '清理已合并的分支',
                        vars: { branch: status.branch, names: mergedNames.join('、'), count: mergedNames.length },
                        hint: '以下分支已合并到 {branch}，将用安全的 -d 删除（未合并的不会被删）：\n{names}',
                        fields: [],
                        confirm: '删除 {count} 个分支',
                        submit: () => write({ op: 'pruneMerged', names: mergedNames }),
                      })
                    }}
                  >
                    <Brush />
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
            {!local.length &&
              (needle && allLocal.length ? (
                <div className="hint">
                  <T>未匹配到分支</T>
                </div>
              ) : (
                <div className="hint hint-empty">
                  <GitBranch aria-hidden="true" />
                  <span>
                    <T>首次提交后显示分支</T>
                  </span>
                </div>
              ))}
          </Group>
          <Group
            nested id={'worktrees:' + rid} name="工作树"
            count={worktrees.length}
            empty={worktrees.length < 2}
            extra={
              <>
                {worktrees.some((w) => w.prunable) && (
                  <button
                    title={t('清理目录已删除的工作树记录')}
                    aria-label={t('清理工作树记录')}
                    onClick={(e) => {
                      e.preventDefault()
                      void write({ op: 'worktreePrune' })
                    }}
                  >
                    <Brush />
                  </button>
                )}
                {plus('新建工作树', () => newWorktree())}
              </>
            }
          >
            {worktrees.length > 1 ? (
              worktrees.map((w) => {
                const items = worktreeOptions(w, { open: w.current ? undefined : () => openWorktree(w.path) })
                return (
                  <div
                    key={w.path}
                    className={'tree' + (w.current ? ' chosen' : '')}
                    data-merged={w.prunable ? true : undefined}
                    onContextMenu={(e) => popup(menuAt(e, items))}
                  >
                    <button
                      aria-current={w.current || undefined}
                      title={[
                        w.path,
                        w.main ? t('主工作树') : '',
                        w.locked ? t('已锁定：{reason}', { reason: w.locked }) : '',
                        w.prunable ? t('{reason}，可以清理', { reason: w.prunable }) : '',
                        w.current ? t('当前打开的工作树') : !w.prunable && !w.bare ? t('双击打开') : '',
                      ]
                        .filter(Boolean)
                        .join('\n')}
                      onDoubleClick={() => !w.current && !w.prunable && !w.bare && openWorktree(w.path)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !w.current && !w.prunable && !w.bare) {
                          e.preventDefault()
                          openWorktree(w.path)
                        }
                      }}
                    >
                      {w.current ? <Check /> : <FolderTree />}
                      <MiddleText text={leaf(w.path)} />
                      <small className="wt-branch">
                        {w.branch || (w.bare ? <T>裸仓库</T> : w.head.slice(0, 7))}
                      </small>
                      {w.locked && <Lock className="wt-lock" aria-label={t('已锁定')} />}
                      {w.prunable && (
                        <small className="track" data-dir="gone">
                          <T>已删除</T>
                        </small>
                      )}
                    </button>
                    <button
                      title={t('工作树操作')}
                      aria-label={t('{name} 工作树操作', { name: leaf(w.path) })}
                      onClick={(e) => popup(menuAt(e, items))}
                    >
                      <Ellipsis />
                    </button>
                  </div>
                )
              })
            ) : (
              <div className="hint">
                <T>在另一个目录同时检出其他分支，不用来回切换或储藏。</T>
              </div>
            )}
          </Group>
          <Group nested id={'remotes:' + rid} name="远程" count={remotes.length} extra={plus('添加远程仓库', () => remotePrompt(prompt, write, remotes.map((r) => r.name)))}>
            {remotes.map(({ name, url }) => {
              const items = groupedMenu(
                [
                  ['Fetch', () => write({ op: 'fetch', remote: name })],
                  ['Fetch 并清理已删除的分支', () => write({ op: 'fetch', remote: name, prune: true })],
                ],
                [
                  [
                    '修改地址…',
                    () =>
                      prompt({
                        title: '编辑 {name}',
                        vars: { name },
                        hint: urlHint,
                        fields: ['地址'],
                        initial: [url],
                        confirm: '保存',
                        submit: ([url]) => write({ op: 'editRemote', name, url }),
                      }),
                  ],
                  [
                    '重命名…',
                    () =>
                      prompt({
                        title: '重命名远程 {name}',
                        vars: { name },
                        hint: '远程分支的跟踪关系会随之改名；其他电脑上的设置不受影响。',
                        fields: [
                          {
                            label: '新名称',
                            validate: (v) =>
                              nameError(v) || (v !== name && remotes.some((x) => x.name === v) ? '已有同名远程' : ''),
                          },
                        ],
                        initial: [name],
                        confirm: '重命名',
                        submit: ([next]) => void write({ op: 'renameRemote', name, next }),
                      }),
                  ],
                ],
                [
                  ['复制名称', () => copy(name)],
                  ['复制地址', () => copy(url)],
                ],
                [['移除远程…', () => write({ op: 'removeRemote', name }), 'danger']],
              )
              const tracked = byRemote.get(name) ?? []
              return (
                <div key={name} className="remote-block">
                  <div className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
                    <button title={url} onClick={(e) => popup(menuAt(e, items))}>
                      <Globe />
                      <span>{name}</span>
                      <small>{tracked.length || ''}</small>
                    </button>
                    <button
                      title={t('远程操作')}
                      aria-label={t('{name} 远程操作', { name })}
                      onClick={(e) => popup(menuAt(e, items))}
                    >
                      <Ellipsis />
                    </button>
                  </div>
                  {!!tracked.length && <div className="nested">{branches(tracked, name + '/')}</div>}
                </div>
              )
            })}
            {branches(unmatched)}
            {!remotes.length && (
              <div className="hint">
                <T>尚未配置远程，无法 Fetch、Pull 或 Push。</T>
              </div>
            )}
          </Group>
          <Group
            nested
            id={'tags:' + rid}
            name="标签"
            count={status.tags.length}
            extra={
              !!status.tags.length &&
              !!remotes.length && (
                <>
                  {unpushed && (
                    <button
                      title={t('只看远程没有的标签')}
                      aria-label={t('只看远程没有的标签')}
                      aria-pressed={onlyUnpushed}
                      data-on={onlyUnpushed || undefined}
                      onClick={(e) => {
                        e.preventDefault()
                        filterUnpushed(!onlyUnpushed)
                      }}
                    >
                      <Funnel />
                    </button>
                  )}
                  <button
                    title={t(tagRemotes.answers ? '重新检查标签是否已推送' : '检查标签是否已推送')}
                    aria-label={t(tagRemotes.answers ? '重新检查标签是否已推送' : '检查标签是否已推送')}
                    aria-busy={tagRemotes.checking}
                    disabled={tagRemotes.checking}
                    onClick={(e) => {
                      e.preventDefault()
                      void tagRemotes.check()
                    }}
                  >
                    <Globe />
                  </button>
                </>
              )
            }
          >
            {shownTags.map((tag) => {
              const { name, hash } = tag
              const items = groupedMenu([['在历史中查看', () => revealCommit(hash)]], [
                [
                  '从此标签新建分支…',
                  () =>
                    prompt({
                      title: '从标签 {name} 新建分支',
                      vars: { name },
                      hint: '新分支从这个标签指向的提交开始，并立即切换过去。',
                      fields: [
                        {
                          label: '分支名称',
                          validate: (v) => nameError(v) || (status.branches.some((b) => !b.remote && b.name === v) ? '已有同名分支' : ''),
                        },
                      ],
                      confirm: '创建并切换',
                      submit: ([created]) => void write({ op: 'create', name: created, from: `refs/tags/${name}` }),
                    }),
                ],
                [
                  '检出此标签（分离 HEAD）…',
                  () =>
                    prompt({
                      title: '检出标签 {name}',
                      vars: { name },
                      hint:
                        '检出后 HEAD 会脱离分支：之后在这里做的提交不属于任何分支，切回分支后可能找不到。要在这里继续开发，请先从它新建分支。有改动会被覆盖时，Git 会拒绝切换。',
                      fields: [],
                      confirm: '检出',
                      submit: () => void write({ op: 'checkout', hash }),
                    }),
                ],
              ], tagActions(status, tag, copy, write, tagRemotes.recheck))
              const found = remoteStates(remotes, tagRemotes.answers, tag)
              const sync = tagSync(found)
              const said = found.map((r) => t(remoteStateText[r.state], { remote: r.remote }))
              return (
                <div key={name} className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
                  <button
                    title={[`${name} → ${hash.slice(0, 8)}`, tag.message, ...said].filter(Boolean).join('\n')}
                    onClick={(e) => popup(menuAt(e, items))}
                  >
                    <Tag />
                    <span>{name}</span>
                    {sync && <i className="tag-sync" data-state={sync} role="img" aria-label={said.join('，')} />}
                    <small>
                      <code>{hash.slice(0, 7)}</code>
                    </small>
                  </button>
                  <button
                    title={t('标签操作')}
                    aria-label={t('{name} 标签操作', { name })}
                    onClick={(e) => popup(menuAt(e, items))}
                  >
                    <Ellipsis />
                  </button>
                </div>
              )
            })}
            {!status.tags.length && (
              <div className="hint hint-empty">
                <Tag aria-hidden="true" />
                <span>
                  <T>右键历史提交创建标签</T>
                </span>
              </div>
            )}
            {filtering && !!status.tags.length && !unpushed.size && (
              <div className="hint hint-empty">
                <Check aria-hidden="true" />
                <span>
                  <T>每个标签远程都有</T>
                </span>
              </div>
            )}
          </Group>
          <Group nested id={'stash:' + rid} name="储藏" count={status.stashes.length}>
            {status.stashes.map(({ index, hash, message, date }) => {
              const items = groupedMenu(
                [['查看内容…', () => viewStash({ index, hash, message, date })]],
                [
                  ['弹出（恢复并删除）', () => write({ op: 'stashPop', index, hash })],
                  ['应用（保留储藏）', () => write({ op: 'stashApply', index, hash })],
                ],
                [['删除储藏…', () => write({ op: 'stashDrop', index, hash }), 'danger']],
              )
              // Git's own wording: "WIP on <branch>: …" for work in progress, "On <branch>: …" for a named stash.
              const wip = /^WIP on /.test(message)
              const text = message.replace(/^On [^:]+: /, '').replace(/^WIP on [^:]+: /, '')
              return (
                <div key={hash} className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
                  <button
                    title={[`stash@{${index}} · ${t(message)}`, fullTime(date), t('单击查看内容')].join('\n')}
                    onClick={() => viewStash({ index, hash, message, date })}
                    onKeyDown={(e) => {
                      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) popup(menuAt(e as never, items))
                    }}
                  >
                    <Archive />
                    <span>
                      {wip && (
                        <>
                          <T>进行中</T>
                          {': '}
                        </>
                      )}
                      <T>{text}</T>
                    </span>
                    <small>
                      <Ago date={date} />
                    </small>
                  </button>
                  <button
                    title={t('储藏操作')}
                    aria-label={t('{ref} 储藏操作', { ref: `stash@{${index}}` })}
                    onClick={(e) => popup(menuAt(e, items))}
                  >
                    <Ellipsis />
                  </button>
                </div>
              )
            })}
            {!status.stashes.length && (
              <div className="hint">
                <T>储藏更改</T> <kbd>{keyLabel('stash')}</kbd>
              </div>
            )}
          </Group>
        </>
    ) : (
      <div className="hint" aria-busy="true">
        <T>加载中</T>
      </div>
    )

  /** Opens a repository, and with `branch` checks that local branch out in it once it is open. */
  async function enter(r: Repo, branch?: string) {
    const next = await manage({ op: 'visit', id: r.id })
    if (branch && next?.active === r.id) setPending({ id: r.id, name: branch })
  }
  /**
   * The branches, worktrees and remote branches of a repository that is not open. They come from a light read
   * (`refs`), so these rows can open the repository or a worktree, copy names and remove a worktree; everything
   * else needs the repository open, where its full status is at hand.
   */
  function lazySections(r: Repo) {
    const info = lazy.data[r.id]
    const refs = info?.refs
    if (!refs)
      return info?.error ? (
        <div className="hint" role="alert">
          {t(info.error)}
        </div>
      ) : (
        <div className="hint" aria-busy="true">
          <T>加载中</T>
        </div>
      )
    const all = nameHit(r)
    const match = (b: Refs['branches'][number]) => !needle || all || b.name.toLowerCase().includes(needle)
    const locals = refs.branches.filter((b) => !b.remote)
    const localsShown = locals.filter(match)
    const rowsOf = (list: Refs['branches'], prefix = ''): ReactNode[] => {
      const row = (b: Refs['branches'][number], nested: boolean) => {
        const { name, remote, upstream, ahead, behind, date, gone, subject, author } = b
        const active = !remote && !refs.detached && refs.branch === name
        const elsewhere = remote ? undefined : refs.worktrees.find((w) => !w.current && w.branch === name)
        const go = () =>
          elsewhere
            ? void manage({ op: 'openWorktree', id: r.id, path: elsewhere.path })
            : void enter(r, remote || active ? undefined : name)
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
            key={(remote ? 'r' : 'l') + name}
            className={'tree' + (nested ? ' in-folder' : '')}
            onContextMenu={(e) => popup(menuAt(e, items))}
          >
            <button
              title={[
                name,
                subject ? `${subject}${author ? ` · ${author}` : ''}` : '',
                date ? t('最近提交 {date}', { date: fullTime(date) }) : '',
                gone ? t('上游分支已在远程删除') : '',
                upstream
                  ? ahead || behind
                    ? t('上游 {upstream}（领先 {ahead}，落后 {behind}）', { upstream, ahead, behind })
                    : t('上游 {upstream}（已同步）', { upstream })
                  : '',
                elsewhere
                  ? t('已在工作树 {path} 中检出，双击打开', { path: elsewhere.path })
                  : remote || active
                    ? t('双击切换到此仓库')
                    : t('双击切换到此仓库并检出'),
              ]
                .filter(Boolean)
                .join('\n')}
              onDoubleClick={go}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  go()
                }
              }}
            >
              {active ? <Check /> : elsewhere ? <FolderTree aria-label={t('在其他工作树中检出')} /> : <GitBranch />}
              <MiddleText text={shownName} />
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
            </button>
            <button
              title={t('分支操作')}
              aria-label={t('{name} 分支操作', { name })}
              onClick={(e) => popup(menuAt(e, items))}
            >
              <Ellipsis />
            </button>
          </div>
        )
      }
      // Names are only displayed grouped; the actions always get the original ref.
      const shownList = list.length > BRANCH_LIMIT ? list.slice(0, BRANCH_LIMIT) : list
      const more =
        list.length > shownList.length ? (
          <div key={'more' + prefix} className="hint">
            <T vars={{ count: list.length - shownList.length }}>{'还有 {count} 个分支没有列出，可以用上方搜索框查找。'}</T>
          </div>
        ) : null
      if (shownList[0]?.remote && !prefix) return [...shownList.map((b) => row(b, false)), more]
      const groups = branchFolders(shownList.map((branch) => ({ name: branch.name.slice(prefix.length), branch })))
      return [
        ...groups.map(({ folder, items }): ReactNode =>
          folder ? (
            <details key={'f' + folder} className="folder" open>
              <summary>
                <ChevronDown aria-hidden="true" />
                <Folder aria-hidden="true" />
                <span>{folder}</span>
                <small>{items.length}</small>
              </summary>
              {items.map(({ branch }) => row(branch, true))}
            </details>
          ) : (
            items.map(({ branch }) => row(branch, false))
          ),
        ),
        more,
      ]
    }
    const { byRemote, unmatched } = groupRemoteBranches(
      refs.remotes.map((x) => x.name),
      refs.branches.filter((b) => b.remote && match(b)),
    )
    return (
      <>
        <Group nested id={'local:' + r.id} name="本地分支" count={locals.length}>
          {rowsOf(localsShown)}
          {!localsShown.length &&
            (needle && locals.length ? (
              <div className="hint">
                <T>未匹配到分支</T>
              </div>
            ) : (
              <div className="hint hint-empty">
                <GitBranch aria-hidden="true" />
                <span>
                  <T>首次提交后显示分支</T>
                </span>
              </div>
            ))}
        </Group>
        <Group nested id={'worktrees:' + r.id} name="工作树" count={refs.worktrees.length}>
          {(refs.worktrees.length > 1 ? refs.worktrees : []).map((w) => {
            const open = () =>
              w.main ? void manage({ op: 'visit', id: r.id }) : void manage({ op: 'openWorktree', id: r.id, path: w.path })
            const items = worktreeOptions(w, { open, rid: r.id, reload: () => lazy.reload(r.id) })
            return (
              <div
                key={w.path}
                className="tree"
                data-merged={w.prunable ? true : undefined}
                onContextMenu={(e) => popup(menuAt(e, items))}
              >
                <button
                  title={[
                    w.path,
                    w.main ? t('主工作树') : '',
                    w.locked ? t('已锁定：{reason}', { reason: w.locked }) : '',
                    w.prunable ? t('{reason}，可以清理', { reason: w.prunable }) : '',
                    !w.prunable && !w.bare ? t('双击打开') : '',
                  ]
                    .filter(Boolean)
                    .join('\n')}
                  onDoubleClick={() => !w.prunable && !w.bare && open()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !w.prunable && !w.bare) {
                      e.preventDefault()
                      open()
                    }
                  }}
                >
                  <FolderTree />
                  <MiddleText text={leaf(w.path)} />
                  <small className="wt-branch">{w.branch || (w.bare ? <T>裸仓库</T> : w.head.slice(0, 7))}</small>
                  {w.locked && <Lock className="wt-lock" aria-label={t('已锁定')} />}
                  {w.prunable && (
                    <small className="track" data-dir="gone">
                      <T>已删除</T>
                    </small>
                  )}
                </button>
                <button
                  title={t('工作树操作')}
                  aria-label={t('{name} 工作树操作', { name: leaf(w.path) })}
                  onClick={(e) => popup(menuAt(e, items))}
                >
                  <Ellipsis />
                </button>
              </div>
            )
          })}
        </Group>
        <Group nested id={'remotes:' + r.id} name="远程" count={refs.remotes.length}>
          {refs.remotes.map(({ name, url }) => {
            const items: Options = [
              ['切换到此仓库', () => void enter(r)],
              ['复制名称', () => copy(name)],
              ['复制地址', () => copy(url)],
            ]
            const tracked = byRemote.get(name) ?? []
            return (
              <div key={name} className="remote-block">
                <div className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
                  <button title={url} onClick={(e) => popup(menuAt(e, items))}>
                    <Globe />
                    <span>{name}</span>
                    <small>{tracked.length || ''}</small>
                  </button>
                  <button
                    title={t('远程操作')}
                    aria-label={t('{name} 远程操作', { name })}
                    onClick={(e) => popup(menuAt(e, items))}
                  >
                    <Ellipsis />
                  </button>
                </div>
                {!!tracked.length && <div className="nested">{rowsOf(tracked, name + '/')}</div>}
              </div>
            )
          })}
          {rowsOf(unmatched)}
        </Group>
      </>
    )
  }
  /** One repository of the tree: a fold toggle, the repository row, and below it, when open, its sections. */
  const repoRow = (r: Repo, nested: boolean) => {
    const open = isOpen(r.id)
    const gone = state.missing.includes(r.id)
    return (
      <div key={r.id} className="repo-node" data-live={r.id === liveId || undefined}>
        <div className={'repo-row' + (nested ? ' in-folder' : '')} data-open={open || undefined}>
          <button
            className="repo-toggle"
            aria-expanded={open}
            title={t(open ? '折叠 {name}' : '展开 {name}', { name: r.name })}
            aria-label={t(open ? '折叠 {name}' : '展开 {name}', { name: r.name })}
            onClick={() => setOpen(r.id, !open)}
          >
            <ChevronDown aria-hidden="true" />
          </button>
          <div
            className={'tree ' + (current === r.id ? 'chosen' : '')}
            onContextMenu={(e) => popup(menuAt(e, repoItems(r)))}
          >
            <button
              aria-current={current === r.id || undefined}
              title={[
                r.path,
                r.worktreeOf && t('工作树，属于 {path}', { path: r.worktreeOf }),
                gone ? t('目录已移动或删除，可在菜单中重新定位') : t('双击打开所在目录'),
              ]
                .filter(Boolean)
                .join('\n')}
              onClick={() => {
                if (current !== r.id) manage({ op: 'visit', id: r.id })
              }}
              onDoubleClick={() => manage({ op: 'open', id: r.id })}
            >
              {r.star ? <Star className="star" fill="currentColor" /> : r.worktreeOf ? <FolderTree /> : <FolderGit2 />}
              <span>{r.name}</span>
              {gone && <TriangleAlert className="repo-missing" aria-label={t('目录已移动或删除')} />}
            </button>
            <button
              title={t('仓库操作')}
              aria-label={t('{name} 仓库操作', { name: r.name })}
              onClick={(e) => popup(menuAt(e, repoItems(r)))}
            >
              <Ellipsis />
            </button>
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
              lazySections(r)
            )}
          </div>
        )}
      </div>
    )
  }
  const boxRef = useRef<HTMLElement>(null)
  const markRef = useRef<HTMLSpanElement>(null)
  useSharedIndicator(boxRef, markRef, '.tree.chosen')
  return (
    <aside
      ref={boxRef}
      className="sidebar"
      aria-label={t('仓库导航')}
      style={SPRING_VARS as CSSProperties}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && liveKeys.length) setSelection([])
      }}
    >
      <span className="shared-indicator tree-indicator" ref={markRef} aria-hidden="true" />
      <div className="search">
        <Search />
        <input
          type="search"
          aria-label={t('搜索仓库和分支')}
          placeholder={tp('搜索仓库和分支')}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            e.currentTarget.closest('aside')?.scrollTo({ top: 0 })
          }}
        />
        <kbd className="search-kbd" aria-hidden="true" title={t('命令面板 ({keys})', { keys: keyLabel('palette') })}>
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
          <button className="sel-clear" aria-label={t('清空选择')} title={t('清空选择（Esc）')} onClick={() => setSelection([])}>
            <X />
          </button>
        </div>
      )}
      <Group
        name="仓库"
        count={roots.length}
        extra={
          <button
            title={t('添加仓库')}
            aria-label={t('添加仓库')}
            onClick={(e) => {
              e.preventDefault()
              popup(menuAt(e, add))
            }}
          >
            <Plus />
          </button>
        }
      >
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
                  <ChevronDown aria-hidden="true" />
                  {sec.key === 'star' ? <Star aria-hidden="true" /> : <Folder aria-hidden="true" />}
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
          </div>
        )}
      </Group>
      {stash && status && (
        <StashView
          id={state.active}
          status={status}
          stash={stash}
          write={write}
          prompt={prompt}
          close={() => viewStash(undefined)}
        />
      )}
    </aside>
  )
}
