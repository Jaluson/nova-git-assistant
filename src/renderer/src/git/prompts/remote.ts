import type { Command } from '@shared/ipc'
import { nameError } from '@shared/names'
import type { Form } from '@/ui/Dialog'

export const urlHint = '使用 HTTPS、SSH 或本地路径，不要在地址中填写密码或 Token。'
export function remotePrompt(prompt: (f: Form) => void, write: (c: Command) => void, existing: string[] = []) {
  prompt({
    title: '添加远程仓库',
    hint: urlHint,
    fields: [{ label: '名称', naming: true, validate: (v) => nameError(v) || (existing.includes(v) ? '已有同名远程' : '') }, '地址'],
    // The first remote is usually origin; with origin taken, upstream is the usual second.
    initial: [['origin', 'upstream'].find((n) => !existing.includes(n)) ?? ''],
    confirm: '添加',
    submit: ([name, url]) => write({ op: 'addRemote', name, url }),
  })
}
