// Owner: R6. The commit menu (history row, detail, palette) and its prompts.
import type { Commit } from '../../../shared/ipc'
import { lbl, type Option } from '../components'
import { nameError, newTagError } from '../../../shared/names'
import { short, type Shared } from './types'

export function tagPrompt({ prompt, write, status }: Shared, c: Commit) {
  const existing = { tags: status.tags.map((t) => t.name), branches: status.branches.map((b) => b.name) }
  prompt({
    title: '为 {hash} 创建标签',
    vars: { hash: short(c.hash) },
    fields: [
      { label: '标签名称', validate: (v) => newTagError(v, existing) },
      { label: '标签说明', optional: true, multiline: true, hint: '填写说明会创建附注标签。' },
    ],
    confirm: '创建标签',
    submit: ([name, message]) => void write({ op: 'tagCreate', name, hash: c.hash, message }),
  })
}

export function branchFromPrompt({ prompt, write, status }: Shared, c: Commit) {
  prompt({
    title: '从 {hash} 新建分支',
    vars: { hash: short(c.hash) },
    hint: '新分支从这个提交开始，并立即切换过去。',
    fields: [
      {
        label: '分支名称',
        validate: (v) =>
          nameError(v) || (status.branches.some((b) => !b.remote && b.name === v) ? '已有同名分支' : ''),
      },
    ],
    confirm: '创建并切换',
    submit: ([name]) => void write({ op: 'create', name, from: c.hash }),
  })
}

export function checkoutPrompt({ prompt, write }: Shared, c: Commit) {
  prompt({
    title: '检出 {hash}',
    vars: { hash: short(c.hash) },
    hint:
      '检出后 HEAD 会脱离分支：之后在这里做的提交不属于任何分支，切回分支后可能找不到。要在这里继续开发，请先从它新建分支。有改动会被覆盖时，Git 会拒绝切换。',
    fields: [],
    confirm: '检出',
    submit: () => void write({ op: 'checkout', hash: c.hash }),
  })
}

/** Menu entries shared by a history row and the commit detail. */
export function commitActions(shared: Shared, c: Commit): Option[] {
  const { status, copy, write } = shared
  const dirty = status.changes.length > 0
  const here = !status.detached && !!status.branch
  const isHead = c.hash === status.head
  const items: Option[] = [
    ['复制提交哈希', copy(c.hash, '复制提交哈希').run],
    ['复制短哈希', copy(short(c.hash), '复制短哈希').run],
    ['复制标题', copy(c.subject, '复制标题').run],
    ['在此创建标签…', () => tagPrompt(shared, c)],
  ]
  items.push(['从此提交新建分支…', () => branchFromPrompt(shared, c)])
  if (shared.worktree) items.push(['在新工作树中检出…', () => shared.worktree!(c.hash)])
  if (!isHead) items.push(['检出此提交（分离 HEAD）…', () => checkoutPrompt(shared, c)])
  // A merge commit is picked or reverted relative to its first parent.
  const merge = c.parents.length > 1
  const mainline = merge ? { mainline: 1 } : {}
  items.push([
    merge ? 'Cherry-pick 合并提交到当前分支…' : 'Cherry-pick 到当前分支…',
    () =>
      shared.prompt({
        title: 'Cherry-pick 提交',
        hint: dirty
          ? '工作区有未提交的更改，请先提交或储藏后再试。'
          : merge
            ? '把合并提交 {hash} {subject} 相对第一父提交的更改作为新提交应用到 {branch}。遇到冲突时可在工作区中止。'
            : '把 {hash} {subject} 的更改作为新提交应用到 {branch}。遇到冲突时可在工作区中止。',
        vars: { hash: short(c.hash), subject: c.subject, branch: status.branch ?? '' },
        fields: [],
        confirm: '拣选',
        submit: () => void write({ op: 'cherryPick', hash: c.hash, ...mainline }),
      }),
  ])
  items.push([
    merge ? 'Revert 合并提交…' : 'Revert 此提交…',
    () =>
      shared.prompt({
        title: 'Revert 提交',
        hint: dirty
          ? '工作区有未提交的更改，请先提交或储藏后再试。'
          : merge
            ? '创建一个新提交来撤销合并提交 {hash} 带进来的更改（以第一父提交为主线），历史不会被改写。之后再合并同一个分支时，需要先还原这次 Revert。'
            : '创建一个新提交来撤销 {hash} 的更改，历史不会被改写。',
        vars: { hash: short(c.hash) },
        fields: [],
        confirm: '还原',
        submit: () => void write({ op: 'revert', hash: c.hash, ...mainline }),
      }),
  ])
  if (here && !isHead && !status.operation) {
    items.push([lbl('将 {branch} 变基到此提交…', { branch: status.branch }), () => void write({ op: 'rebase', onto: c.hash })])
    // Only commits no remote has can be left behind; the main process checks every remote.
    if (shared.reach?.has(c.hash) !== false && (!status.upstream || status.outgoing.length)) {
      items.push(['重置到此提交，更改保留在暂存区…', () => void write({ op: 'resetTo', hash: c.hash, mode: 'soft' }), 'danger'])
      items.push(['重置到此提交，更改保留在工作区…', () => void write({ op: 'resetTo', hash: c.hash, mode: 'mixed' }), 'danger'])
    }
  }
  // A commit the upstream already has can't be undone (the main process checks every remote too).
  // Not during a merge or rebase either, where Git refuses to reset.
  const pushed = !!status.upstream && !status.outgoing.includes(c.hash)
  if (isHead && c.parents.length === 1 && !pushed && !status.operation)
    items.push(['撤销此提交（保留更改）', () => void write({ op: 'undoCommit', hash: c.hash }), 'danger'])
  return items
}


/** Menu entries for several picked commits (list order, newest first): compare, pick, squash, copy. */
export function selectionActions(shared: Shared, commits: Commit[]): Option[] {
  const { copy } = shared
  return [['复制提交哈希', copy(commits.map((c) => c.hash).join('\n'), '复制提交哈希').run]]
}
