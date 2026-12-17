import { useState, type ReactNode } from 'react'
import {
  Archive,
  Brush,
  Check,
  ChevronDown,
  Ellipsis,
  Folder,
  FolderGit2,
  FolderTree,
  GitBranch,
  Lock,
  Globe,
  Plus,
  Search,
  Star,
  Tag,
  TriangleAlert,
} from 'lucide-react'
import { Group, MiddleText, menuAt, type Options, type Form, type Popup } from './components'
import { branchFolders, fullTime, groupRemoteBranches } from './format'
import { Ago } from './Ago'
import { StashView, type Stash } from './StashView'
import { nameError } from '../../shared/names'
import { keyLabel } from './shortcuts'
import { groupSections } from './repoList'
import { groupPrompt } from './Overview'
import { readStored, writeStored } from './persist'
import type { Action, Command, Repo, State, Status } from '../../shared/ipc'
import { remoteTarget } from './branchTarget'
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
  manage: (a: Action) => void
  write: (c: Command) => Promise<string | null> | void
  popup: (p: Popup) => void
  prompt: (f: Form) => void
  add: Options
  copy: (text: string) => void
  /** Opens the branch comparison with this branch as the head. */
  compare?: (head: string) => void
}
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
    hint:
      '工作树是同一个仓库的另一个目录，可以同时检出另一个分支，两边各自修改和提交，不用来回切换或储藏。' +
      (from ? `新分支会从 ${from} 创建并跟踪它。` : '填已有的本地分支会直接检出它，填新名字会从当前提交创建分支。'),
    fields: [
      {
        label: '分支',
        validate: (v) =>
          nameError(v) || (taken.has(v) ? `这个分支已在 ${leaf(taken.get(v)!)} 中检出，一个分支只能在一个工作树里` : ''),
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
    title: remote ? `检出 ${name}` : `切换到 ${name}`,
    hint:
      `当前有 ${changed.length} 个文件的改动还没提交。` +
      '带着改动切换时，不冲突的改动会跟到新分支上；如果会覆盖文件，Git 会拒绝切换。' +
      '储藏后切换会把所有改动（包括未跟踪文件）存进储藏列表，之后可以随时恢复。',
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
export default function Sidebar({ state, status, manage, write, popup, prompt, add, copy, compare }: Props) {
  const [query, search] = useState('')
  const needle = query.trim().toLowerCase()
  const [picked, pick] = useState('')
  const [stash, viewStash] = useState<Stash>()
  const [folded, setFolded] = useState<string[]>(() => readStored('repo-groups-folded', [] as string[]))
  const current = state.active
  const repoItems = (r: Repo): Options => [
    ['切换到此仓库', () => manage({ op: 'visit', id: r.id })],
    [r.star ? '取消收藏' : '收藏', () => manage({ op: 'star', id: r.id })],
    ['打开所在目录', () => manage({ op: 'open', id: r.id })],
    ['设置分组…', () => groupPrompt(prompt, manage, [r], state.repos)],
    ...(r.id === current && status
      ? ([
          status.speedup.untrackedCache || status.speedup.fsmonitor
            ? ['关闭 Git 加速', () => write({ op: 'speedup', enable: false })]
            : ['开启 Git 加速…', () => write({ op: 'speedup', enable: true })],
        ] as Options)
      : []),
    ['重新定位…', () => manage({ op: 'locate', id: r.id })],
    ['从列表移除（不删除文件）', () => manage({ op: 'forget', id: r.id }), 'danger'],
  ]
  const repos = state.repos.filter(
    (r) => r.path.toLowerCase().includes(needle) || !!r.group?.toLowerCase().includes(needle),
  )
  // With groups, starred and grouped repositories get foldable sections; otherwise one flat list.
  const sections = groupSections(repos, '')
  const grouped = sections.some((x) => x.key.startsWith('g:'))
  const repoRow = (r: Repo, nested: boolean) => (
    <div
      key={r.id}
      className={'tree ' + (current === r.id ? 'chosen' : '') + (nested ? ' in-folder' : '')}
      onContextMenu={(e) => popup(menuAt(e, repoItems(r)))}
    >
      <button
        aria-current={current === r.id || undefined}
        title={
          r.path +
          (r.worktreeOf ? `\n工作树，属于 ${r.worktreeOf}` : '') +
          (state.missing.includes(r.id) ? '\n目录已移动或删除，可在菜单中重新定位' : '\n双击打开所在目录')
        }
        onClick={() => {
          if (current !== r.id) manage({ op: 'visit', id: r.id })
        }}
        onDoubleClick={() => manage({ op: 'open', id: r.id })}
      >
        {r.star ? <Star className="star" fill="currentColor" /> : r.worktreeOf ? <FolderTree /> : <FolderGit2 />}
        <span>{r.name}</span>
        {state.missing.includes(r.id) && (
          <TriangleAlert className="repo-missing" aria-label="目录已移动或删除" />
        )}
      </button>
      <button title="仓库操作" aria-label={`${r.name} 仓库操作`} onClick={(e) => popup(menuAt(e, repoItems(r)))}>
        <Ellipsis />
      </button>
    </div>
  )
  const remotes = status?.remotes ?? []
  const allLocal = status?.branches.filter((b) => !b.remote) ?? []
  // The search box filters branches by name too, so one box finds a repository or a branch.
  const shown = (b: Status['branches'][number]) => !needle || b.name.toLowerCase().includes(needle)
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
        <span>还有 {list.length - first.length} 个分支没有列出，可以用上方搜索框查找。</span>
        <button className="secondary" onClick={() => setExpanded((e) => [...e, key])}>
          显示全部 {list.length} 个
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
                  title: `检出 ${name}`,
                  hint: `本地已有分支 ${short}，但它没有跟踪 ${name}。为新的本地分支换一个名称：`,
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
        const items: Options = []
        if (elsewhere) items.push([`打开工作树 ${leaf(elsewhere.path)}`, change])
        else if (!active) {
          if (!here)
            items.push([
              away
                ? `打开工作树 ${leaf(away.path)}（${local!.name}）`
                : local
                  ? `切换到本地分支 ${local.name}`
                  : taken ? '换个名称检出…' : remote ? '创建跟踪分支并切换' : '切换到此分支',
              change,
            ])
          items.push(
            [
              `合并到 ${status.branch}…`,
              () =>
                prompt({
                  title: '合并分支',
                  fields: [],
                  hint: `将 ${name} 合并到 ${status.branch}，冲突需要手动解决。`,
                  confirm: '合并',
                  submit: () => write({ op: 'merge', name }),
                }),
            ],
          )
        }
        if (!active && !elsewhere)
          items.push([
            '在新工作树中检出…',
            () => {
              const own = remote ? remotes.find((r) => name.startsWith(r.name + '/'))?.name : undefined
              newWorktree(own ? name.slice(own.length + 1) : name, remote ? name : undefined)
            },
          ])
        if (compare && !active) items.push([`与 ${status.detached ? '当前提交' : status.branch} 比较`, () => compare(name)])
        items.push(['复制分支名', () => copy(name)])
        if (!remote) {
          const own = remotes.find((r) => upstream.startsWith(r.name + '/'))?.name
          // Push to the upstream's remote, or to each remote when there is no upstream yet.
          for (const r of own ? [own] : remotes.slice(0, 3).map((x) => x.name))
            items.push([
              upstream ? `推送到 ${upstream}` : `推送到 ${r}（设置上游）`,
              () => write({ op: 'pushBranch', name, remote: r }),
            ])
          if (own && ahead && behind)
            items.push([
              `强制推送到 ${upstream}…`,
              () =>
                prompt({
                  title: '强制推送',
                  hint:
                    `${name} 与 ${upstream} 已经分叉（领先 ${ahead}，落后 ${behind}）。` +
                    `强制推送会用本地的 ${name} 覆盖远程，远程那 ${behind} 个提交会从分支上消失。` +
                    '如果有人在你上次 Fetch 之后又推送过，Git 会拒绝，不会丢失他们的提交。',
                  fields: [],
                  confirm: '强制推送',
                  submit: () => write({ op: 'pushBranch', name, remote: own, force: true }),
                }),
              'danger',
            ])
          items.push([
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
          if (!active && !elsewhere) items.push(['删除分支…', () => write({ op: 'delete', name }), 'danger'])
        } else items.push(['删除远程分支…', () => write({ op: 'deleteRemoteBranch', name }), 'danger'])
        const label = name.slice(prefix.length)
        const shown = nested ? label.slice(label.indexOf('/') + 1) : label
        return (
          <div
            key={key}
            className={'tree ' + (picked === key ? 'picked' : '') + (nested ? ' in-folder' : '')}
            data-merged={(!remote && !active && merged) || undefined}
            onContextMenu={(e) => popup(menuAt(e, items))}
          >
            <button
              className={active ? 'active' : ''}
              aria-current={active || undefined}
              title={
                name +
                (subject ? `\n${subject}${author ? ` · ${author}` : ''}` : '') +
                (date ? `\n最近提交 ${fullTime(date)}` : '') +
                (gone ? '\n上游分支已在远程删除' : '') +
                (!remote && !active && merged ? '\n已合并到当前分支，可以清理' : '') +
                (upstream ? `\n上游 ${upstream}${ahead || behind ? `（领先 ${ahead}，落后 ${behind}）` : '（已同步）'}` : '') +
                (active
                  ? '\n当前分支'
                  : elsewhere
                    ? `\n已在工作树 ${elsewhere.path} 中检出，双击打开`
                    : here
                      ? `\n本地分支 ${local!.name} 正在跟踪它`
                      : away
                        ? `\n跟踪它的本地分支 ${local!.name} 已在工作树 ${away.path} 中检出，双击打开`
                        : local
                        ? `\n双击切换到跟踪它的本地分支 ${local.name}`
                        : '\n双击' + (remote ? '创建跟踪分支' : '切换'))
              }
              onClick={() => pick(key)}
              onDoubleClick={() => !active && !here && change()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !active && !here) {
                  e.preventDefault()
                  change()
                }
              }}
            >
              {active ? <Check /> : elsewhere ? <FolderTree aria-label="在其他工作树中检出" /> : <GitBranch />}
              <MiddleText text={shown} />
              {!!ahead && (
                <small className="track" data-dir="out" aria-label={`领先 ${ahead}`}>
                  ↑{ahead}
                </small>
              )}
              {!!behind && (
                <small className="track" data-dir="in" aria-label={`落后 ${behind}`}>
                  ↓{behind}
                </small>
              )}
              {gone && (
                <small className="track" data-dir="gone" aria-label="上游已删除">
                  已删除
                </small>
              )}
            </button>
            <button title="分支操作" aria-label={`${name} 分支操作`} onClick={(e) => popup(menuAt(e, items))}>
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
      title={title}
      aria-label={title}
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
  return (
    <aside className="sidebar" aria-label="仓库导航">
      <div className="search">
        <Search />
        <input
          type="search"
          aria-label="搜索仓库和分支"
          placeholder="搜索仓库和分支"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            e.currentTarget.closest('aside')?.scrollTo({ top: 0 })
          }}
        />
      </div>
      <Group
        name="仓库"
        count={state.repos.length}
        extra={
          <button
            title="添加仓库"
            aria-label="添加仓库"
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
                  <span>{sec.title}</span>
                  <small>{sec.repos.length}</small>
                </summary>
                {sec.repos.map((r) => repoRow(r, true))}
              </details>
            ))
          : sections.flatMap((sec) => sec.repos).map((r) => repoRow(r, false))}
        {!repos.length && <div className="hint">{query ? '未匹配到仓库' : '暂无仓库'}</div>}
      </Group>
      {status && (
        <>
          <Group
            name="本地分支"
            count={allLocal.length}
            extra={
              <>
                {!!mergedNames.length && (
                  <button
                    title={`清理已合并的分支（${mergedNames.length}）`}
                    aria-label="清理已合并的分支"
                    onClick={(e) => {
                      e.preventDefault()
                      prompt({
                        title: '清理已合并的分支',
                        hint: `以下分支已合并到 ${status.branch}，将用安全的 -d 删除（未合并的不会被删）：\n${mergedNames.join('、')}`,
                        fields: [],
                        confirm: `删除 ${mergedNames.length} 个分支`,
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
            {!local.length && <div className="hint">{needle && allLocal.length ? '未匹配到分支' : '首次提交后显示分支'}</div>}
          </Group>
          <Group
            name="工作树"
            count={worktrees.length}
            extra={
              <>
                {worktrees.some((w) => w.prunable) && (
                  <button
                    title="清理目录已删除的工作树记录"
                    aria-label="清理工作树记录"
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
                const entry = state.repos.find((r) => samePath(r.path, w.path))
                const items: Options = []
                if (!w.current && !w.prunable && !w.bare) items.push(['打开', () => openWorktree(w.path)])
                items.push(['复制路径', () => copy(w.path)])
                if (!w.main && !w.current && !w.prunable && !w.locked)
                  items.push([
                    '删除工作树…',
                    async () => {
                      const r = await write({ op: 'worktreeRemove', path: w.path })
                      // Its folder is gone, so its entry in the repository list goes too.
                      if (typeof r === 'string' && entry) manage({ op: 'forget', id: entry.id })
                    },
                    'danger',
                  ])
                return (
                  <div
                    key={w.path}
                    className={'tree' + (w.current ? ' chosen' : '')}
                    data-merged={w.prunable ? true : undefined}
                    onContextMenu={(e) => popup(menuAt(e, items))}
                  >
                    <button
                      aria-current={w.current || undefined}
                      title={
                        w.path +
                        (w.main ? '\n主工作树' : '') +
                        (w.locked ? `\n已锁定：${w.locked}` : '') +
                        (w.prunable ? `\n${w.prunable}，可以清理` : '') +
                        (w.current ? '\n当前打开的工作树' : !w.prunable && !w.bare ? '\n双击打开' : '')
                      }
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
                      <small className="wt-branch">{w.branch || (w.bare ? '裸仓库' : w.head.slice(0, 7))}</small>
                      {w.locked && <Lock className="wt-lock" aria-label="已锁定" />}
                      {w.prunable && (
                        <small className="track" data-dir="gone">
                          已删除
                        </small>
                      )}
                    </button>
                    <button title="工作树操作" aria-label={`${leaf(w.path)} 工作树操作`} onClick={(e) => popup(menuAt(e, items))}>
                      <Ellipsis />
                    </button>
                  </div>
                )
              })
            ) : (
              <div className="hint hint-action">
                <span>在另一个目录同时检出其他分支，不用来回切换或储藏。</span>
                <button className="secondary" onClick={() => newWorktree()}>
                  <Plus />
                  新建工作树
                </button>
              </div>
            )}
          </Group>
          <Group
            name="远程"
            count={remotes.length}
            extra={plus('添加远程仓库', () => remotePrompt(prompt, write, remotes.map((r) => r.name)))}
          >
            {remotes.map(({ name, url }) => {
              const items: Options = [
                ['复制地址', () => copy(url)],
                [
                  '修改地址…',
                  () =>
                    prompt({
                      title: `编辑 ${name}`,
                      hint: urlHint,
                      fields: ['地址'],
                      initial: [url],
                      confirm: '保存',
                      submit: ([url]) => write({ op: 'editRemote', name, url }),
                    }),
                ],
                ['移除远程…', () => write({ op: 'removeRemote', name }), 'danger'],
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
                    <button title="远程操作" aria-label={`${name} 远程操作`} onClick={(e) => popup(menuAt(e, items))}>
                      <Ellipsis />
                    </button>
                  </div>
                  {!!tracked.length && <div className="nested">{branches(tracked, name + '/')}</div>}
                </div>
              )
            })}
            {branches(unmatched)}
            {!remotes.length && (
              <div className="hint hint-action">
                <span>尚未配置远程，无法 Fetch、Pull 或 Push。</span>
                <button className="secondary" onClick={() => remotePrompt(prompt, write, remotes.map((r) => r.name))}>
                  <Plus />
                  添加远程
                </button>
              </div>
            )}
          </Group>
          <Group name="标签" count={status.tags.length}>
            {status.tags.map(({ name, hash }) => {
              const items: Options = [
                ['复制标签名', () => copy(name)],
                ['复制提交哈希', () => copy(hash)],
                ...remotes.map(
                  (r): Options[number] => [`推送到 ${r.name}`, () => write({ op: 'pushTag', remote: r.name, name })],
                ),
                ['删除本地标签…', () => write({ op: 'tagDelete', name }), 'danger'],
              ]
              return (
                <div key={name} className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
                  <button title={`${name} → ${hash.slice(0, 8)}`} onClick={(e) => popup(menuAt(e, items))}>
                    <Tag />
                    <span>{name}</span>
                    <small>
                      <code>{hash.slice(0, 7)}</code>
                    </small>
                  </button>
                  <button title="标签操作" aria-label={`${name} 标签操作`} onClick={(e) => popup(menuAt(e, items))}>
                    <Ellipsis />
                  </button>
                </div>
              )
            })}
            {!status.tags.length && <div className="hint">右键历史提交创建标签</div>}
          </Group>
          <Group name="储藏" count={status.stashes.length}>
            {status.stashes.map(({ index, hash, message, date }) => {
              const items: Options = [
                ['查看内容…', () => viewStash({ index, hash, message, date })],
                ['弹出（恢复并删除）', () => write({ op: 'stashPop', index, hash })],
                ['应用（保留储藏）', () => write({ op: 'stashApply', index, hash })],
                ['删除储藏…', () => write({ op: 'stashDrop', index, hash }), 'danger'],
              ]
              return (
                <div key={hash} className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
                  <button
                    title={`stash@{${index}} · ${message}\n${fullTime(date)}\n单击查看内容`}
                    onClick={() => viewStash({ index, hash, message, date })}
                    onKeyDown={(e) => {
                      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) popup(menuAt(e as never, items))
                    }}
                  >
                    <Archive />
                    <span>{message.replace(/^On [^:]+: /, '').replace(/^WIP on [^:]+: /, '进行中: ')}</span>
                    <small>
                      <Ago date={date} />
                    </small>
                  </button>
                  <button title="储藏操作" aria-label={`stash@{${index}} 储藏操作`} onClick={(e) => popup(menuAt(e, items))}>
                    <Ellipsis />
                  </button>
                </div>
              )
            })}
            {!status.stashes.length && (
              <div className="hint">
                储藏更改 <kbd>{keyLabel('stash')}</kbd>
              </div>
            )}
          </Group>
        </>
      )}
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
