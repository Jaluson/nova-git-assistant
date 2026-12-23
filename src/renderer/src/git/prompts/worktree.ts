import type { Command, Status } from '@shared/ipc'
import { nameError } from '@shared/names'
import type { Form } from '@/ui/Dialog'

/** The last part of a file system path, with either separator. */
export const absolutePathError = (v: string) => (/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(v.trim()) ? '' : '请填写完整路径')
export const leaf = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path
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
        validate: absolutePathError,
      },
    ],
    initial: [branch, worktreePath(beside, branch || 'worktree')],
    follow: { from: 0, to: 1, value: (name) => worktreePath(beside, name || 'worktree') },
    alternative: { label: '只创建', submit: (values) => void go(values, false) },
    confirm: '创建并打开',
    submit: (values) => void go(values, true),
  })
}
