import type { Action, Repo } from '@shared/ipc'
import { groupNames } from '@shared/batch'
import type { Form } from '@/ui/Dialog'

/** Why a text cannot name a workspace; '' when it can. */
export const workspaceError = (v: string) =>
  v.length > 40
    ? '最多 40 个字符'
    : [...v].some((ch) => ch.charCodeAt(0) < 32)
      ? '不能包含控制字符'
      : v === '默认'
        ? '“默认”是保留名称'
        : ''

const ids = (repos: Repo[]) => repos.map((r) => r.id) as [string, ...string[]]

/** Asks which workspace some repositories go to; an empty name takes them back to the default one. */
export function groupPrompt(prompt: (f: Form) => void, manage: (a: Action) => void, repos: Repo[], all: Repo[]) {
  if (!repos.length) return
  const groups = groupNames(all)
  const same = repos.every((r) => r.group === repos[0].group)
  prompt({
    title: repos.length === 1 ? '移到工作空间：{name}' : '移到工作空间（{count} 个仓库）',
    vars: { ...(repos.length === 1 ? { name: repos[0].name } : { count: repos.length }), groups: groups.join('、') },
    fields: [
      {
        label: '工作空间名称',
        optional: true,
        hint: groups.length ? '已有工作空间：{groups}。填新名称即新建；留空回到默认工作空间。' : '填名称即新建工作空间；留空回到默认工作空间。',
        validate: workspaceError,
      },
    ],
    initial: [same ? (repos[0].group ?? '') : ''],
    confirm: '保存',
    submit: ([group]) => manage({ op: 'group', ids: ids(repos), group }),
  })
}

export function renameWorkspacePrompt(prompt: (f: Form) => void, manage: (a: Action) => void, name: string, repos: Repo[]) {
  prompt({
    title: '重命名工作空间：{name}',
    vars: { name },
    fields: [{ label: '工作空间名称', validate: workspaceError }],
    initial: [name],
    confirm: '保存',
    submit: ([group]) => manage({ op: 'group', ids: ids(repos), group }),
  })
}

export function dissolveWorkspacePrompt(prompt: (f: Form) => void, manage: (a: Action) => void, name: string, repos: Repo[]) {
  prompt({
    title: '解散工作空间：{name}',
    vars: { name, count: repos.length },
    hint: '里面的 {count} 个仓库会回到默认工作空间，磁盘上的文件不受影响。',
    fields: [],
    confirm: '解散',
    submit: () => manage({ op: 'group', ids: ids(repos), group: '' }),
  })
}
