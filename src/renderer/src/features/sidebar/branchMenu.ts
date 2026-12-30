import type { Status } from '@shared/ipc'
import { nameError, newBranchError } from '@shared/names'
import { grouped as groupedMenu, type Options, submenu } from '@/ui/Menu'
import { lbl } from '@/ui/label'
import { switchBranch } from '@/git/prompts/branch'
import { leaf } from '@/git/prompts/worktree'
import { remoteTarget } from './branchTarget'
import type { SideTools } from './kit'

type Doing = {
  /** Opens the branch comparison: heads compared with base (default: the current branch). */
  compare?: (heads: string[], base?: string) => void
  merge: (names: string[]) => void
  openHistory: (names: string[]) => void
  openWorktree: (path: string) => void
  newWorktree: (branch?: string, from?: string) => void
  /** The mark that keeps the branch out of merges. */
  ignore: { marked: boolean; toggle: () => void; rename: (next: string) => void }
}
/** What can be done with a branch of the open repository, and what a double-click on it does (`change`). */
export function branchMenu(
  { write, prompt, copy }: SideTools,
  status: Status,
  { name, remote, upstream, ahead, behind }: Status['branches'][number],
  { compare, merge, openHistory, openWorktree, newWorktree, ignore }: Doing,
) {
  const { remotes, worktrees } = status
  const active = !remote && !status.detached && status.branch === name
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
                naming: true,
                validate: (v) =>
                  newBranchError(v, status.branches),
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
      () => newWorktree(short, remote ? name : undefined),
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
            naming: true,
            validate: (v) => newBranchError(v, status.branches),
          },
        ],
        initial: [remote && !status.branches.some((b) => !b.remote && b.name === short) ? short : ''],
        confirm: '创建并切换',
        submit: ([created]) => void write({ op: 'create', name: created, from: name }),
      }),
  ])
  use.push(['查看提交历史', () => openHistory([name])])
  use.push([ignore.marked ? '取消忽略合并' : '忽略合并', ignore.toggle])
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
    // Whenever the upstream has what the branch lacks: diverged, or behind alone after a reset or an undo.
    if (tracked && behind)
      sync.push([
        lbl('强制推送到 {upstream}…', { upstream }),
        () =>
          prompt({
            title: '强制推送',
            vars: { name, upstream, ahead, behind },
            hint: ahead
              ? '{name} 与 {upstream} 已经分叉（领先 {ahead}，落后 {behind}）。强制推送会用本地的 {name} 覆盖远程，远程那 {behind} 个提交会从分支上消失。如果有人在你上次 Fetch 之后又推送过，Git 会拒绝，不会丢失他们的提交。'
              : '{name} 落后 {upstream} {behind} 个提交。强制推送会把远程退回到本地的位置，那 {behind} 个提交会从远程分支上消失。如果有人在你上次 Fetch 之后又推送过，Git 会拒绝，不会丢失他们的提交。',
            fields: [],
            confirm: '强制推送',
            danger: true,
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
              naming: true,
              validate: (v) => newBranchError(v, status.branches, name),
            },
          ],
          initial: [name],
          confirm: '重命名',
          submit: async ([next]) => {
            if ((await write({ op: 'rename', name, next })) !== null) ignore.rename(next)
          },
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
  return { items: groupedMenu(use, create, sync, edit, remove), change, elsewhere, here, away, local }
}
