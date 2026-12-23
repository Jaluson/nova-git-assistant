import type { Form } from '@/ui/Dialog'
import type { Write } from '@/git/context'

/** Prompts for an optional stash message, then stashes. Shared with the keyboard shortcut. */
export function stashPrompt(prompt: (f: Form) => void, write: Write, untracked: boolean, files?: string[]) {
  prompt({
    title: files ? '储藏所选文件' : untracked ? '储藏全部更改（含未跟踪文件）' : '储藏已跟踪的更改',
    hint: files
      ? '只有这些文件会恢复到最近一次提交，稍后可在侧栏“储藏”中恢复。'
      : '储藏后工作区会恢复到最近一次提交，稍后可在侧栏“储藏”中恢复。',
    fields: [{ label: '说明', optional: true }],
    confirm: '储藏',
    submit: ([message]) => void write({ op: 'stashPush', untracked, message, ...(files?.length && { files: files as [string, ...string[]] }) }),
  })
}
