// The commit menu (history row, detail, palette) and its prompts.
import type { Commit } from '@shared/ipc'
import { nameError, newBranchError, newTagError } from '@shared/names'
import type { Vars } from '@shared/i18n'
import { type ShortcutId, shortcuts } from '@/lib/shortcuts'
import { withExits } from '@/motion/list'
import type { Form } from '@/ui/Dialog'
import { grouped, type Option, type Options, submenu } from '@/ui/Menu'
import { lbl } from '@/ui/label'
import { errorText } from '@/git/session'
import { readIgnored, setIgnored } from '@/git/ignoredMerge'
import { type Shared, short } from './types'
import type { PredictWhat } from './Prediction'
import {
  exitsOf,
  fixupInto as foldInto,
  fromCommits,
  indexOf,
  type Model,
  nudge,
  presetSquash,
  setAction,
  setMessage,
  toPlan,
} from './rebaseModel'
import { requestDialog } from './SplitDialog'
import type { HistoryKeyId } from './keys'

export function tagPrompt({ prompt, write, status }: Shared, c: Commit) {
  const existing = { tags: status.tags.map((t) => t.name), branches: status.branches.map((b) => b.name) }
  prompt({
    title: '为 {hash} 创建标签',
    vars: { hash: short(c.hash) },
    fields: [
      { label: '标签名称', naming: true, validate: (v) => newTagError(v, existing) },
      { label: '标签说明', optional: true, multiline: true, hint: '填写说明会创建附注标签。' },
    ],
    confirm: '创建标签',
    submit: ([name, message]) => void write({ op: 'tagCreate', name, hash: c.hash, message }),
  })
}

/** Asks for the name of a new branch that starts at `hash` and is switched to at once. */
export function newBranchAt({ prompt, write, status }: Shared, hash: string) {
  prompt({
    title: '从 {hash} 新建分支',
    vars: { hash: short(hash) },
    hint: '新分支从这个提交开始，并立即切换过去。',
    fields: [
      {
        label: '分支名称',
        naming: true,
        validate: (v) =>
          newBranchError(v, status.branches),
      },
    ],
    confirm: '创建并切换',
    submit: ([name]) => void write({ op: 'create', name, from: hash }),
  })
}
export const branchFromPrompt = (shared: Shared, c: Commit) => newBranchAt(shared, c.hash)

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

// ------------------------------------------------------------ prediction

/** What `predict` found: files that would conflict. Undefined when this Git cannot tell or the answer was late. */
export type Forecast = { clean: boolean; files: string[] }
/** The longest a menu action waits for a prediction before it goes on without one. */
const FORECAST_WAIT = 4000
const LISTED_FILES = 8

export async function forecast(shared: Shared, what: PredictWhat): Promise<Forecast | undefined> {
  const late = new Promise<undefined>((done) => setTimeout(() => done(undefined), FORECAST_WAIT))
  try {
    const p = await Promise.race([window.nova.run(shared.id, { op: 'predict', what }), late])
    if (!p || !p.available) return undefined
    return { clean: p.clean, files: [...new Set(p.conflicts.map((c) => c.path))] }
  } catch {
    // A prediction is only a courtesy: the operation itself reports its conflicts.
    return undefined
  }
}

/** The form with the prediction written into its hint. Without one it is returned as it is. */
export function withForecast(form: Form, f: Forecast | undefined): Form {
  if (!f) return form
  const vars: Vars = { ...form.vars }
  let hint = form.hint ? form.hint + '\n' : ''
  if (f.clean && !f.files.length) hint += '试算结果：预计不会产生冲突。'
  else {
    hint += '试算结果：会冲突的文件：{files}'
    vars.files = f.files.slice(0, LISTED_FILES).join('、')
    if (f.files.length > LISTED_FILES) {
      hint += '，另有 {more} 个'
      vars.more = f.files.length - LISTED_FILES
    }
  }
  return { ...form, hint, vars }
}

// ------------------------------------------------------------- messages

/** A notice the user has to acknowledge: used where a menu action cannot go on and says why. */
export function inform(shared: Shared, title: string, text: string) {
  shared.prompt({ title, hint: '{text}', vars: { text }, fields: [], confirm: '知道了', submit: () => {} })
}
const failed = (shared: Shared) => (e: unknown) => inform(shared, '无法整理提交', errorText(e))

// ----------------------------------------------------------- rewrite plans

/** Whether a remote already has `hash` (the branch tracks one and the commit is not among the outgoing ones). */
export const isPushed = (status: Shared['status'], hash: string) => !!status.upstream && !status.outgoing.includes(hash)

/** Why `c` cannot be rewritten, or '' when it can. Only a hint: the main process checks every remote. */
export function rewriteBlock(shared: Shared, c: Commit): string {
  const { status, reach } = shared
  if (!status.branch || status.detached) return '分离 HEAD 时不能整理提交'
  if (status.operation) return '有未完成的操作，请先完成或中止'
  if (reach && !reach.has(c.hash)) return '不在当前分支上'
  if (isPushed(status, c.hash)) return '已推送，不能改写'
  if (c.parents.length > 1) return '合并提交不能整理'
  if (!c.parents.length) return '根提交不能整理'
  return ''
}
/** Whether the parent of `c` could be rewritten too (a squash or move down touches it). */
const parentBlock = (shared: Shared, c: Commit): string =>
  c.parents[0] && isPushed(shared.status, c.parents[0]) ? '上一个提交已推送，不能改写' : ''

/** The commits of `base..HEAD` as a plan that changes nothing yet. */
export async function loadModel(shared: Shared, base: string): Promise<Model> {
  return fromCommits(base, shared.status.head!, await loadRange(shared, base))
}
/** The commits of `base..HEAD`, oldest first. */
export async function loadRange(shared: Shared, base: string): Promise<Commit[]> {
  const head = shared.status.head
  if (!head) throw new Error('当前分支还没有提交')
  const r = await window.nova.run(shared.id, { op: 'compareRange', from: base, to: head })
  if (r.more) throw new Error('范围超过 300 个提交，请从更近的提交开始整理')
  return [...r.commits].reverse()
}
const commitInfo = (shared: Shared, hash: string) => window.nova.run(shared.id, { op: 'commitInfo', rev: hash })
const messageOf = async (shared: Shared, hash: string) =>
  (await window.nova.run(shared.id, { op: 'detail', hash })).message.trimEnd()

/**
 * Runs the plan. Conflicts that are foreseen are listed first and the user decides; otherwise it goes straight
 * to the main process, which asks for its own confirmation.
 */
export async function submitModel(shared: Shared, m: Model, title: string, hint: string, vars?: Vars) {
  const plan = toPlan(m)
  const f = await forecast(shared, { kind: 'rewrite', plan })
  const go = () => {
    // Rows that leave: dropped ones slide out, squashed and folded ones collapse into the commit they join.
    void withExits(exitsOf(m), () => shared.write({ op: 'rewrite', plan }))
  }
  if (f && f.files.length)
    shared.prompt(withForecast({ title, hint, vars, fields: [], confirm: '继续整理', submit: go }, f))
  else go()
}

/** Loads the range from the parent of `from`, lets `edit` change the plan around `c`, and runs it. */
async function rewriteAround(
  shared: Shared,
  from: Commit,
  c: Commit,
  edit: (m: Model, index: number) => Model,
  title: string,
  hint: string,
) {
  const base = from.parents[0]
  if (!base) throw new Error('根提交不能整理')
  const m = await loadModel(shared, base)
  const index = indexOf(m, c.hash)
  if (index < 0) throw new Error('这个提交不在当前分支上')
  await submitModel(shared, edit(m, index), title, hint, { hash: short(c.hash), subject: c.subject })
}

export async function rewordPrompt(shared: Shared, c: Commit) {
  const message = await messageOf(shared, c.hash)
  shared.prompt({
    title: '修改 {hash} 的说明',
    vars: { hash: short(c.hash) },
    hint: '只改说明，文件不变。此提交之后的提交会跟着生成新的提交。',
    fields: [{ label: '提交说明', multiline: true, validate: (v) => (v.trim() ? '' : '说明不能为空') }],
    initial: [message],
    confirm: '修改说明',
    submit: ([text]) =>
      void rewriteAround(
        shared,
        c,
        c,
        (m, i) => setMessage(setAction(m, i, 'reword'), i, text),
        '修改提交说明',
        '{hash} {subject}',
      ).catch(failed(shared)),
  })
}

export async function dropCommit(shared: Shared, c: Commit) {
  await rewriteAround(
    shared,
    c,
    c,
    (m, i) => setAction(m, i, 'drop'),
    '删除提交',
    '删除 {hash} {subject} 后，之后的提交会重新应用，有冲突时会停下。',
  )
}

/** Moves `c` one place in the history: `up` makes it newer. */
export async function moveCommit(shared: Shared, c: Commit, up: boolean) {
  // Moving down swaps with the parent, so the plan has to start below it.
  const parent = up ? c : await commitInfo(shared, c.parents[0]!)
  const reason = rewriteBlock(shared, parent)
  if (reason) throw new Error(reason)
  await rewriteAround(
    shared,
    parent,
    c,
    (m, i) => nudge(m, i, up ? 1 : -1),
    up ? '上移提交' : '下移提交',
    '调整 {hash} {subject} 的顺序后，之后的提交会重新应用，有冲突时会停下。',
  )
}

/** Folds `c` into the commit right before it, after the user edits the combined message. */
export async function squashPrompt(shared: Shared, c: Commit) {
  const parent = await commitInfo(shared, c.parents[0]!)
  const reason = rewriteBlock(shared, parent)
  if (reason) throw new Error(reason)
  const [before, after] = await Promise.all([messageOf(shared, parent.hash), messageOf(shared, c.hash)])
  shared.prompt({
    title: '把 {hash} 压缩到上一个提交',
    vars: { hash: short(c.hash) },
    hint: '两个提交合成一个，文件改动合并。下面是合并后的说明，可以修改。',
    fields: [{ label: '合并后的说明', multiline: true, validate: (v) => (v.trim() ? '' : '说明不能为空') }],
    initial: [before + '\n\n' + after],
    confirm: '压缩',
    submit: ([text]) =>
      void rewriteAround(
        shared,
        parent,
        c,
        (m, i) => setMessage(setAction(m, i, 'squash'), i - 1, text),
        '压缩提交',
        '{hash} {subject}',
      ).catch(failed(shared)),
  })
}

/** Folds `c` into `target` (an older commit of the branch) as a fixup: its message is dropped. */
export function fixupCommit(shared: Shared, c: Commit, target: Commit) {
  const hint = '{hash} {subject} 会并入更早的提交，它自己的说明不保留。'
  return rewriteAround(
    shared,
    target,
    c,
    (m) => foldInto(m, c.hash, target.hash),
    '并入到另一个提交',
    hint,
  ).catch(failed(shared))
}

/** Older commits `c` could be folded into, nearest first: its first-parent ancestors that can still be rewritten. */
export async function fixupTargets(shared: Shared, c: Commit): Promise<Commit[]> {
  const [parent] = c.parents
  if (!parent) return []
  // Read from its parent on, however far down the branch that is.
  const page = await window.nova.run(shared.id, { op: 'history', skip: 0, query: '', refs: [parent], firstParent: true })
  const known = new Map(page.map((x) => [x.hash, x]))
  const out: Commit[] = []
  for (let p = known.get(parent); p && out.length < 30; p = known.get(p.parents[0] ?? '')) {
    if (rewriteBlock(shared, p)) break
    out.push(p)
  }
  return out
}
export async function fixupPicker(shared: Shared, c: Commit) {
  const targets = await fixupTargets(shared, c)
  if (!targets.length) throw new Error('前面没有可以并入的未推送提交')
  const shown = requestDialog({ kind: 'fixup', commit: c, targets, choose: (t) => void fixupCommit(shared, c, t) })
  if (!shown) throw new Error('当前界面不能选择目标，请把提交拖到要并入的提交上')
}

/** Runs a rewrite step; a failure is told to the user instead of vanishing. */
const attempt = (shared: Shared, p: Promise<unknown>) => void p.catch(failed(shared))

// ---------------------------------------------------------- push up to here

/** Longest remote name that starts `upstream` ("origin/feature" -> origin, feature). */
function upstreamParts(shared: Shared): { remote: string; branch: string } | undefined {
  const { upstream, remotes } = shared.status
  const hit = remotes.map((r) => r.name).filter((n) => upstream.startsWith(n + '/')).sort((a, b) => b.length - a.length)[0]
  return hit ? { remote: hit, branch: upstream.slice(hit.length + 1) } : undefined
}

export function pushToPrompt(shared: Shared, c: Commit) {
  const { status } = shared
  const up = upstreamParts(shared)
  shared.prompt({
    title: '推送到 {hash} 为止',
    vars: { hash: short(c.hash) },
    hint: '把这个提交及之前的提交推送到远程分支。只允许快进，不会强制推送；之后的提交留在本地。',
    fields: [
      {
        label: '远程',
        validate: (v) => (status.remotes.some((r) => r.name === v) ? '' : '没有这个远程'),
      },
      { label: '远程分支', validate: nameError },
    ],
    initial: [up?.remote ?? status.remotes[0]?.name ?? '', up?.branch ?? status.branch],
    confirm: '推送',
    submit: ([remote, branch]) => void shared.write({ op: 'pushTo', remote, hash: c.hash, branch }),
  })
}

// ------------------------------------------------- cherry-pick, revert, rebase
const dirtyHint = '工作区有未提交的更改，请先提交或储藏后再试。'

export async function cherryPickPrompt(shared: Shared, c: Commit) {
  const { status, write } = shared
  const dirty = status.changes.length > 0
  // A merge commit is picked or reverted relative to its first parent.
  const merge = c.parents.length > 1
  const mainline = merge ? { mainline: 1 } : {}
  const f = dirty ? undefined : await forecast(shared, { kind: 'cherryPick', hash: c.hash, ...mainline })
  const marked = readIgnored(shared.id).has(c.hash) ? '这个提交已标记为忽略合并。\n' : ''
  shared.prompt(
    withForecast(
      {
        title: 'Cherry-pick 提交',
        hint: dirty
          ? dirtyHint
          : marked +
            (merge
              ? '把合并提交 {hash} {subject} 相对第一父提交的更改作为新提交应用到 {branch}。遇到冲突时可在工作区中止。'
              : '把 {hash} {subject} 的更改作为新提交应用到 {branch}。遇到冲突时可在工作区中止。'),
        vars: { hash: short(c.hash), subject: c.subject, branch: status.branch ?? '' },
        fields: [],
        confirm: '拣选',
        submit: () => void write({ op: 'cherryPick', hash: c.hash, ...mainline }),
      },
      f,
    ),
  )
}

export async function revertPrompt(shared: Shared, c: Commit) {
  const { status, write } = shared
  const dirty = status.changes.length > 0
  const merge = c.parents.length > 1
  const mainline = merge ? { mainline: 1 } : {}
  const f = dirty ? undefined : await forecast(shared, { kind: 'revert', hash: c.hash, ...mainline })
  shared.prompt(
    withForecast(
      {
        title: 'Revert 提交',
        hint: dirty
          ? dirtyHint
          : merge
            ? '创建一个新提交来撤销合并提交 {hash} 带进来的更改（以第一父提交为主线），历史不会被改写。之后再合并同一个分支时，需要先还原这次 Revert。'
            : '创建一个新提交来撤销 {hash} 的更改，历史不会被改写。',
        vars: { hash: short(c.hash) },
        fields: [],
        confirm: '还原',
        submit: () => void write({ op: 'revert', hash: c.hash, ...mainline }),
      },
      f,
    ),
  )
}

/** Rebases onto `c`: goes straight ahead unless the prediction finds conflicts, which are shown first. */
export async function rebaseOnto(shared: Shared, c: Commit) {
  const go = () => void shared.write({ op: 'rebase', onto: c.hash })
  const f = await forecast(shared, { kind: 'rebase', onto: c.hash })
  if (!f?.files.length) return go()
  shared.prompt(
    withForecast(
      {
        title: '变基到 {hash}',
        hint: '把 {branch} 变基到 {hash}，遇到冲突时会停下，可在工作区解决或中止。',
        vars: { hash: short(c.hash), branch: shared.status.branch },
        fields: [],
        confirm: '变基',
        submit: go,
      },
      f,
    ),
  )
}

// ------------------------------------------------------------ menu entries

/** An action with its reason when it cannot run now (it is still listed, and clicking it says why). */
export type Entry = { name: string; run: () => void; reason?: string; danger?: boolean; key?: ShortcutId }

/** The menu form of an entry. An unavailable one carries its reason and explains it when chosen. */
export function toOption(shared: Shared, e: Entry): Option {
  if (e.reason) {
    const reason = e.reason
    return [lbl('{name}（{reason}）', { name: e.name, reason }), () => inform(shared, '暂时不能执行', reason), 'muted']
  }
  return e.danger ? [e.name, e.run, 'danger'] : [e.name, e.run]
}
/** The label of a shortcut for the palette. */
export const keyOf = (id: ShortcutId) => shortcuts[id].keys[0]

/** The rewrite entries of one commit that is on the current branch. */
export function rewriteEntries(shared: Shared, c: Commit): Entry[] {
  const block = rewriteBlock(shared, c)
  const fromParent = block || parentBlock(shared, c)
  const isHead = c.hash === shared.status.head
  const entries: Entry[] = [
    { name: '改说明…', reason: block, key: 'historyReword', run: () => attempt(shared, rewordPrompt(shared, c)) },
    { name: '并入到…', reason: fromParent, key: 'historyFixup', run: () => attempt(shared, fixupPicker(shared, c)) },
    { name: '压缩到上一个…', reason: fromParent, run: () => attempt(shared, squashPrompt(shared, c)) },
    {
      name: '上移',
      reason: block || (isHead ? '已经是最新的提交' : ''),
      run: () => attempt(shared, moveCommit(shared, c, true)),
    },
    { name: '下移', reason: fromParent, run: () => attempt(shared, moveCommit(shared, c, false)) },
    {
      name: '拆分提交…',
      reason: block,
      run: () => {
        if (!requestDialog({ kind: 'split', commit: c })) inform(shared, '暂时不能执行', '当前界面不能拆分提交')
      },
    },
    {
      name: '删除提交',
      reason: block,
      danger: true,
      key: 'historyDrop',
      run: () => attempt(shared, dropCommit(shared, c)),
    },
  ]
  if (shared.open)
    entries.push({
      name: '从此处交互式变基…',
      reason: block,
      key: 'historyRebase',
      run: () => shared.open!({ kind: 'rebase', from: c.hash }),
    })
  return entries
}

/** Entries for a commit that do not depend on where it is: push up to it, compare with the working tree. */
export function placeEntries(shared: Shared, c: Commit): Entry[] {
  const out: Entry[] = [
    {
      name: '推送到此提交为止…',
      reason: shared.status.remotes.length ? '' : '没有配置远程仓库',
      run: () => pushToPrompt(shared, c),
    },
  ]
  if (shared.open) out.push({ name: '与工作区比较', run: () => shared.open!({ kind: 'compare', from: c.hash, to: 'work' }) })
  return out
}

/** Menu entries shared by a history row and the commit detail. */
export function commitActions(shared: Shared, c: Commit): Option[] {
  const { status, copy, write } = shared
  const here = !status.detached && !!status.branch
  const isHead = c.hash === status.head
  const merge = c.parents.length > 1
  const [pushTo, ...compare] = placeEntries(shared, c).map((e) => toOption(shared, e))

  const apply: Options = [
    [merge ? 'Cherry-pick 合并提交到当前分支…' : 'Cherry-pick 到当前分支…', () => void cherryPickPrompt(shared, c)],
    [merge ? 'Revert 合并提交…' : 'Revert 此提交…', () => void revertPrompt(shared, c)],
  ]
  const create: Options = [
    ['从此提交新建分支…', () => branchFromPrompt(shared, c)],
    ['在此创建标签…', () => tagPrompt(shared, c)],
  ]
  const visit: Options = []
  if (!isHead) visit.push(['检出此提交（分离 HEAD）…', () => checkoutPrompt(shared, c)])
  if (shared.worktree) visit.push(['在新工作树中检出…', () => shared.worktree!(c.hash)])

  // Rewrites only apply to commits of the current branch; elsewhere they would all be greyed out.
  const onBranch = shared.reach?.has(c.hash) !== false
  const rewrites = onBranch ? rewriteEntries(shared, c) : []
  const drops: Options = rewrites.filter((e) => e.danger).map((e) => toOption(shared, e))
  // A commit the upstream already has can't be undone (the main process checks every remote too).
  // Not during a merge or rebase either, where Git refuses to reset.
  if (isHead && c.parents.length === 1 && !isPushed(status, c.hash) && !status.operation)
    drops.push(['撤销此提交（保留更改）', () => void write({ op: 'undoCommit', hash: c.hash }), 'danger'])

  const rebase: Options = []
  const reset: Options = []
  if (here && !isHead && !status.operation) {
    rebase.push([lbl('将 {branch} 变基到此提交…', { branch: status.branch }), () => void rebaseOnto(shared, c)])
    // Only commits no remote has can be left behind; the main process checks every remote.
    if (onBranch && (!status.upstream || status.outgoing.length)) {
      reset.push(['重置到此提交，更改保留在暂存区…', () => void write({ op: 'resetTo', hash: c.hash, mode: 'soft' }), 'danger'])
      reset.push(['重置到此提交，更改保留在工作区…', () => void write({ op: 'resetTo', hash: c.hash, mode: 'mixed' }), 'danger'])
    }
  }

  return grouped(
    apply,
    create,
    [
      ...submenu('检出', visit),
      ...submenu('改写提交', grouped(rewrites.filter((e) => !e.danger).map((e) => toOption(shared, e)), drops)),
      ...submenu('变基与重置', grouped(rebase, reset)),
      ...submenu('比较、推送与标记', [...compare, pushTo!, toOption(shared, ignoreEntry(shared, [c]))]),
    ],
    submenu('复制', [
      ['复制提交哈希', copy(c.hash, '复制提交哈希').run],
      ['复制短哈希', copy(short(c.hash), '复制短哈希').run],
      ['复制标题', copy(c.subject, '复制标题').run],
    ]),
  )
}

// ------------------------------------------------------------- selections

/** Cherry-picks `commits` (newest first, as listed) onto the current branch, oldest first; stops at the first failure. */
export function pickManyPrompt(shared: Shared, commits: Commit[]) {
  const { status, write } = shared
  const oldestFirst = [...commits].reverse()
  const ignored = readIgnored(shared.id)
  const marked = commits.filter((c) => ignored.has(c.hash)).length
  shared.prompt({
    title: '拣选 {count} 个提交',
    vars: { count: commits.length, branch: status.branch ?? '', marked },
    hint:
      '按从旧到新的顺序逐个应用到 {branch}。遇到冲突时会停在那个提交，可在工作区解决或中止。' +
      (marked ? '\n其中 {marked} 个提交已标记为忽略合并。' : ''),
    fields: [],
    confirm: '拣选',
    submit: () =>
      void (async () => {
        for (const c of oldestFirst) {
          const mainline = c.parents.length > 1 ? { mainline: 1 } : {}
          if ((await write({ op: 'cherryPick', hash: c.hash, ...mainline })) === null) return
        }
      })(),
  })
}

/**
 * Marks `commits` to stay out of merges, or takes the mark off when all of them carry it. A merge commit has no change
 * of its own (the merge window does not list it), so it is passed over.
 */
export function ignoreEntry(shared: Shared, commits: Commit[]): Entry {
  const own = commits.filter((c) => c.parents.length < 2)
  const ignored = readIgnored(shared.id)
  const marked = !!own.length && own.every((c) => ignored.has(c.hash))
  return {
    name: marked ? '取消忽略合并' : '忽略合并',
    reason: own.length ? '' : '合并提交本身没有单独的更改，请标记它合入的提交',
    run: () => setIgnored(shared.id, own.map((c) => c.hash), !marked),
  }
}

/**
 * What several picked commits (list order, newest first) are compared as. A run, where each commit is the first parent of
 * the one above it, is one change: from just below its oldest commit. Any other picks compare the oldest with the newest.
 */
export function compareEnds(commits: Commit[]): { from: string; to: string; run: boolean } {
  const oldest = commits.at(-1)!
  const below = oldest.parents[0]
  const run = commits.length > 1 && !!below && commits.every((c, i) => i === commits.length - 1 || c.parents[0] === commits[i + 1]!.hash)
  return { from: run ? below : oldest.hash, to: commits[0]!.hash, run }
}

const needTwo = '请先选择两个或更多提交'

export function selectionEntries(shared: Shared, commits: Commit[]): Entry[] {
  const { status, copy } = shared
  const oldest = commits[commits.length - 1]
  const blocked = commits.map((c) => rewriteBlock(shared, c)).find(Boolean) ?? ''
  const entries: Entry[] = []
  if (shared.open && oldest)
    entries.push({
      name: '比较',
      reason: commits.length < 2 ? needTwo : '',
      run: () => {
        const { from, to } = compareEnds(commits)
        shared.open!({ kind: 'compare', from, to })
      },
    })
  entries.push({
    name: '拣选到当前分支（从旧到新）',
    reason: status.operation ? '有未完成的操作，请先完成或中止' : status.changes.length ? dirtyHint : '',
    run: () => pickManyPrompt(shared, commits),
  })
  if (shared.open && oldest)
    entries.push({
      name: '合并为一个',
      reason: commits.length < 2 ? needTwo : blocked,
      run: () => {
        presetSquash(oldest.hash, commits.map((c) => c.hash))
        shared.open!({ kind: 'rebase', from: oldest.hash })
      },
    })
  entries.push(ignoreEntry(shared, commits))
  entries.push({ name: '复制提交哈希', run: copy(commits.map((c) => c.hash).join('\n'), '复制提交哈希').run })
  return entries
}

/** The entry a history key triggers for `commits` (list order, newest first); several commits use the selection's. */
export function keyedEntry(shared: Shared, commits: Commit[], key: HistoryKeyId): Entry | undefined {
  if (!commits.length) return undefined
  if (commits.length > 1) {
    const entries = selectionEntries(shared, commits)
    // Of the single-commit keys only these have a selection counterpart.
    const name = key === 'historyPick' ? '拣选到当前分支（从旧到新）' : key === 'historyRebase' || key === 'historyFixup' ? '合并为一个' : ''
    return entries.find((e) => e.name === name)
  }
  const c = commits[0]!
  if (key === 'historyPick') {
    const reason = shared.status.operation ? '有未完成的操作，请先完成或中止' : ''
    return { name: 'Cherry-pick 到当前分支…', key, reason, run: () => void cherryPickPrompt(shared, c) }
  }
  return [...rewriteEntries(shared, c), ...placeEntries(shared, c)].find((e) => e.key === key)
}

/** Menu entries for several picked commits (list order, newest first): compare, pick, squash, copy. */
export function selectionActions(shared: Shared, commits: Commit[]): Option[] {
  return selectionEntries(shared, commits).map((e) => toOption(shared, e))
}
