import type { Action, Repo } from '@shared/ipc'
import { groupNames } from '@shared/batch'
import type { Form } from '@/ui/Dialog'

/** Asks for a group name for some repositories; an empty name takes them out of their group. */
export function groupPrompt(prompt: (f: Form) => void, manage: (a: Action) => void, repos: Repo[], all: Repo[]) {
  if (!repos.length) return
  const groups = groupNames(all)
  const same = repos.every((r) => r.group === repos[0].group)
  prompt({
    title: repos.length === 1 ? '设置分组：{name}' : '设置分组（{count} 个仓库）',
    vars: repos.length === 1 ? { name: repos[0].name } : { count: repos.length },
    fields: [
      {
        label: '分组名称',
        optional: true,
        hint: groups.length ? '已有分组：{groups}。留空表示移出分组。' : '留空表示移出分组。',
        validate: (v) => (v.length > 40 ? '最多 40 个字符' : [...v].some((ch) => ch.charCodeAt(0) < 32) ? '不能包含控制字符' : ''),
      },
    ],
    initial: [same ? (repos[0].group ?? '') : ''],
    confirm: '保存',
    submit: ([group]) => manage({ op: 'group', ids: repos.map((r) => r.id) as [string, ...string[]], group }),
  })
}
