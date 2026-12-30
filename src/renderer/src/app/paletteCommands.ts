import { createElement } from 'react'
import {
  type Icon,
  IconBranch,
  IconBranchPlus,
  IconCommit,
  IconFetch,
  IconFolderOpen,
  IconFolderPlus,
  IconFolderSearch,
  IconFork,
  IconGitCompare,
  IconGrid,
  IconHistory,
  IconKeyboard,
  IconLog,
  IconPencil,
  IconPull,
  IconPush,
  IconRefresh,
  IconRepo,
  IconRewind,
  IconSettings,
  IconStash,
  IconTag,
  IconTags,
  IconTerminal,
  IconList,
  IconSliders,
} from '@/icons'
import type { State, Status } from '@shared/ipc'
import { byRecent } from '@shared/repos'
import { keyLabel } from '@/lib/shortcuts'
import type { Form } from '@/ui/Dialog'
import type { Notice } from '@/ui/Toast'
import type { View } from '@/git/context'
import { branchPrompt, switchBranch } from '@/git/prompts/branch'
import { stashPrompt } from '@/git/prompts/stash'
import type { TagRemotes } from '@/git/useTagRemotes'
import { activeHistory, askRecovery, contextCommands } from '@/features/history'
import type { Command as PaletteCommand } from '@/features/palette'
import type { GitWrite } from './hooks/useGitWrite'
import type { RepoSessions } from './hooks/useRepoSessions'

type Actions = {
  state?: State
  id: string
  status?: Status
  view: View
  localNames: string[]
  autoRemote?: string
  pullHint: string
  tagRemotes: TagRemotes
  manage: RepoSessions['manage']
  write: GitWrite['write']
  prompt: (f: Form) => void
  notify: (n: Notice) => void
  show: (dialog: string) => void
  showOverview: () => void
  doRefresh: () => void
  compare: () => void
  switchView: (view: View) => void
  revealCommit: (hash: string) => void
  checkTags: () => Promise<void>
  cloneRepo: () => void
}

const at = (icon: Icon) => createElement(icon, { 'aria-hidden': true })

/** Everything the command palette offers now. */
export function paletteCommands(actions: Actions): PaletteCommand[] {
  const { state, id, status, view, localNames, autoRemote, pullHint, tagRemotes, manage, write, prompt, notify } = actions
  const { show, showOverview, doRefresh, compare, switchView, revealCommit, checkTags, cloneRepo } = actions
  return [
    { label: '刷新状态', icon: at(IconRefresh), keys: keyLabel('refresh').split(' / ')[0], run: doRefresh },
    { label: '打开设置', icon: at(IconSettings), keys: keyLabel('settings'), run: () => show('设置') },
    { label: '查看快捷键', icon: at(IconKeyboard), keys: keyLabel('help'), run: () => show('快捷键') },
    { label: '查看操作日志', icon: at(IconLog), run: () => show('操作日志') },
    { label: '工作空间总览', icon: at(IconGrid), hint: '所有仓库的状态和批量操作', keys: keyLabel('overview'), run: showOverview },
    { label: '扫描文件夹添加仓库…', icon: at(IconFolderSearch), run: () => manage({ op: 'scan' }) },
    ...(status?.branches.length ? [{ label: '比较分支…', icon: at(IconGitCompare), hint: '查看两个分支各自独有的提交和文件差异', run: () => compare() }] : []),
    { label: '打开本地仓库…', icon: at(IconFolderOpen), keys: keyLabel('open'), run: () => manage({ op: 'add' }) },
    { label: '初始化新仓库…', icon: at(IconFolderPlus), run: () => manage({ op: 'init' }) },
    { label: '克隆远程仓库…', icon: at(IconFork), run: cloneRepo },
    ...(status
      ? ([
          { label: '切换到工作区', icon: at(IconList), keys: keyLabel('changes'), run: () => switchView('changes') },
          { label: '切换到历史', icon: at(IconHistory), keys: keyLabel('history'), run: () => switchView('history') },
          { label: '切换到概况', icon: at(IconSliders), keys: keyLabel('insights'), run: () => switchView('insights') },
          // The commands for the commit(s) focused or picked in the open history; unusable ones say why.
          ...(view === 'history'
            ? (() => {
                const open = activeHistory()
                return open
                  ? contextCommands(open.shared, open.commits).map((c) => ({
                      label: c.label,
                      icon: at(IconCommit),
                      group: 'object' as const,
                      keys: c.keys,
                      hint: c.disabled,
                      run: c.disabled ? () => notify({ message: c.disabled! }) : c.run,
                    }))
                  : []
              })()
            : []),
          { label: '在外部编辑器中打开仓库', icon: at(IconPencil), run: () => manage({ op: 'openEditor', id }) },
          { label: '在终端中打开仓库', icon: at(IconTerminal), run: () => manage({ op: 'openTerminal', id }) },
          {
            label: '找回丢弃的更改…',
            icon: at(IconRewind),
            hint: '恢复丢弃的文件和选中行',
            run: () => {
              switchView('history')
              askRecovery('trash')
            },
          },
          {
            label: '找回丢失的提交…',
            icon: at(IconRewind),
            hint: '被重置、改写或随分支删除的提交',
            run: () => {
              switchView('history')
              askRecovery('lost')
            },
          },
          { label: '新建分支…', icon: at(IconBranchPlus), keys: keyLabel('newBranch'), run: () => branchPrompt(prompt, write, localNames) },
          ...(status.changes.length
            ? [{ label: '储藏全部更改…', icon: at(IconStash), keys: keyLabel('stash'), run: () => stashPrompt(prompt, write, true) }]
            : []),
          ...(status.remotes.length
            ? [
                { label: 'Fetch', icon: at(IconFetch), hint: '获取远程更新', run: () => void write({ op: 'fetch', remote: autoRemote! }) },
                { label: 'Pull', icon: at(IconPull), hint: pullHint, run: () => void write({ op: 'pull', remote: autoRemote! }) },
                { label: 'Push', icon: at(IconPush), hint: '推送当前分支', run: () => void write({ op: 'push', remote: autoRemote! }) },
              ]
            : []),
          ...status.branches
            .filter((b) => !b.remote && (status.detached || b.name !== status.branch))
            .map((b) => {
              // Same as the sidebar: a branch checked out in another worktree opens that worktree,
              // and uncommitted changes ask whether to carry or stash them.
              const elsewhere = status.worktrees.find((w) => !w.current && w.branch === b.name)
              return elsewhere
                ? {
                    group: 'place' as const,
                    label: '打开工作树 {branch}',
                    icon: at(IconBranch),
                    labelVars: { branch: b.name },
                    hint: elsewhere.path,
                    run: () => void manage({ op: 'openWorktree', id, path: elsewhere.path }),
                  }
                : {
                    group: 'place' as const,
                    label: '切换分支 {branch}',
                    icon: at(IconBranch),
                    labelVars: { branch: b.name },
                    hint: '分支',
                    run: () => switchBranch(prompt, write, status, b.name),
                  }
            }),
          // After a check of the remotes the hint says which tags they lack, so typing it filters on it.
          ...(status.tags.length && status.remotes.length
            ? [{ label: '检查标签是否已推送', icon: at(IconTags), hint: '询问每个远程是否已有这些标签', run: () => void checkTags() }]
            : []),
          ...status.tags.map((x) => ({
            group: 'place' as const,
            label: '查看标签 {name}',
            icon: at(IconTag),
            labelVars: { name: x.name },
            hint: tagRemotes.unpushed ? (tagRemotes.unpushed.has(x.name) ? '未推送的标签' : '已推送的标签') : '标签',
            run: () => revealCommit(x.hash),
          })),
        ] satisfies PaletteCommand[])
      : []),
    ...byRecent(state?.repos ?? [])
      .filter((r) => r.id !== id)
      .map((r) => ({
        group: 'place' as const,
        label: '切换仓库 {name}',
        icon: at(IconRepo),
        labelVars: { name: r.name },
        hint: r.path,
        run: () => void manage({ op: 'visit', id: r.id }),
      })),
  ]
}
