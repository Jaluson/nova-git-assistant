import type { Command, Status } from '@shared/ipc'
import { nameError } from '@shared/names'
import type { Form } from '@/ui/Dialog'

export function branchPrompt(prompt: (f: Form) => void, write: (c: Command) => void, existing: string[] = []) {
  prompt({
    title: '新建并切换分支',
    fields: [
      {
        label: '分支名称',
        naming: true,
        hint: '从当前提交创建，并立即切换过去。',
        validate: (v) => nameError(v) || (existing.includes(v) ? '已有同名分支' : ''),
      },
    ],
    confirm: '创建',
    submit: ([name]) => write({ op: 'create', name }),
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
