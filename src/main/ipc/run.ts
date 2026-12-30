import { app } from 'electron'
import { z } from 'zod'
import { command } from '../../shared/ipc'
import { sideName } from '../../shared/sides'
import { repository, store, tasks, win } from '../context'
import { invalidateRefs } from '../git'
import { limits as undoLimits } from '../git/undo'
import { mt } from '../lang'
import { finished } from '../notify'
import { confirm, samePath, within } from '../platform'
import { checkRoot, lockKey, readStatus, service } from '../repositories'
import { handle } from './channel'

/**
 * Pushes the user approved together in one dialog, by repository id. Each covers one push of
 * the branch, tip and upstream that the dialog showed, for two minutes.
 */
const pushApprovals = new Map<string, { remote: string; head?: string; branch: string; upstream: string; until: number }>()
const pushList = z.array(z.object({ id: z.string().min(1).max(4096), remote: z.string().min(1).max(4096) })).min(1).max(500)
/** Writes that rewrite files in the working tree, which a development build may be running from. */
const rewrites = new Set(['switch', 'track', 'merge', 'pull', 'cherryPick', 'revert', 'stashApply', 'stashPop', 'stashPush', 'undoCommit', 'checkout', 'rebase', 'resetTo', 'rewrite', 'splitCommit', 'undo'])
/** Repositories whose development-build warning was confirmed this session. */
const devWarned = new Set<string>()
/** Git commands that only read; everything else takes the repository's write lock. */
const reads = new Set([
  'status',
  'refs',
  'summary',
  'lineStats',
  'diff',
  'history',
  'detail',
  'tagInfo',
  'remoteTags',
  'blob',
  'commitInfo',
  'compare',
  'compareDiff',
  'mergeCandidates',
  'unmergedCommits',
  'markedCommits',
  'branchOnlyCommits',
  'contains',
  'fileHistory',
  'lineHistory',
  'blame',
  'compareRange',
  'rangeFileDiff',
  'rangeDiff',
  'predict',
  'rewritePreview',
  'undoLog',
  'conflict',
  'trashLog',
  'trashDiff',
  'lostCommits',
  'insights',
  'beats',
  'authors',
])
/** Commands that talk to a remote and wait their turn in the network queue. */
const networkOps = new Set(['fetch', 'pull', 'push', 'pushTo', 'pushTag', 'pushBranch', 'deleteRemoteBranch', 'tagDeleteRemote', 'remoteTags'])
export function registerRun() {
  handle('cancel', async (id) => {
    if (typeof id !== 'string') throw Error('无效任务')
    if (id) repository(id)
    tasks.cancel(id)
  })
  handle('cancelTask', async (task) => {
    if (typeof task !== 'number' || !Number.isInteger(task)) throw Error('无效任务')
    tasks.cancelTask(task)
  })
  handle('tasks', async () => tasks.list())
  handle('approvePush', async (raw) => {
    const parsed = pushList.safeParse(raw)
    if (!parsed.success) throw Error('无效推送请求')
    const plans = await Promise.all(
      parsed.data.map(async ({ id, remote }) => {
        const { path, name } = repository(id)
        const s = await tasks.run(id, false, (signal) => readStatus(service(id, signal), path))
        if (s.detached || !s.upstream || !s.ahead) return undefined
        return { id, remote, name, head: s.head, branch: s.branch, upstream: s.upstream, ahead: s.ahead }
      }),
    )
    const go = plans.filter((p) => !!p)
    if (!go.length) return []
    await confirm(
      win,
      `推送 ${go.length} 个仓库的当前分支？`,
      go.map((p) => `${p.name}：${p.branch} → ${p.upstream}（${p.ahead} 个提交）`).join('\n'),
    )
    const until = Date.now() + 120000
    for (const p of go)
      pushApprovals.set(p.id, { remote: p.remote, head: p.head, branch: p.branch, upstream: p.upstream, until })
    return go.map((p) => p.id)
  })
  handle('git', (id, raw) => runGit(id, raw))
}
/**
 * One Git command of a registered repository, with everything that goes around it: the check of the command, the
 * write lock, the questions, the task list and the operation log. `agent`: asked for by an external agent over MCP.
 */
export async function runGit(id: unknown, raw: unknown, agent = false) {
  const parsed = command.safeParse(raw)
  if (typeof id !== 'string' || !parsed.success) throw Error('无效 Git 请求')
  const c = parsed.data
  const { path } = repository(id)
  const write = !reads.has(c.op)
  /** When the work itself began, after any question; 0 while there is nothing to report yet. */
  let started = 0
  const lock = write ? await lockKey(id, path) : id
  return tasks
    .run(id, write, async (signal, working) => {
    const git = service(id, signal)
    /** Says the work itself is under way (progress, and a report when it ends), or that it is back to asking. */
    const underWay = (on: boolean) => {
      working(on)
      started = on ? Date.now() : 0
      if (!write || win.isDestroyed()) return
      if (on) win.setProgressBar(2, { mode: 'indeterminate' })
      else win.setProgressBar(-1)
    }
    await checkRoot(git, path)
    let run = c
    // `npm run dev` serves the window straight from its source folder; rewriting that folder
    // hot-reloads the running app with another version of itself, which can leave it blank.
    if (!app.isPackaged && rewrites.has(c.op) && !devWarned.has(id) && within(path, app.getAppPath())) {
      await confirm(
        win,
        '这个仓库是正在以开发模式运行的 Nova 自身的源码',
        [
          path,
          '切换分支、合并、拉取或恢复储藏会改动正在运行的界面代码，开发服务器会立即热更新，界面可能白屏。',
          '操作完成后需要重新运行 npm run dev。想安心管理这个仓库，可以用打包好的版本（npm run dist:win）或另一份克隆。',
          '本次运行中不再提醒这个仓库。',
        ].join('\n'),
      )
      devWarned.add(id)
    }
    if (c.op === 'speedup' && c.enable)
      await confirm(
        win,
        '为这个仓库开启 Git 加速？',
        [
          path,
          '会在这个仓库的 .git/config 中设置：',
          'core.untrackedCache = true：缓存未跟踪文件的扫描结果',
          'core.fsmonitor = true：使用 Git 自带的文件监视进程（Windows 和 macOS，Git 2.37 及以上）',
          '并写入提交图文件（commit-graph），加快历史、文件历史和路径筛选。',
          '只影响这个仓库，命令行里的 Git 也会用上。可以随时在仓库菜单里关闭。',
        ].join('\n'),
      )
    if (c.op === 'worktreeRemove') {
      // The main process looks at the worktree itself and asks; uncommitted work decides --force.
      const s = await readStatus(git, path)
      const target = s.worktrees.find((w) => samePath(w.path, c.path))
      if (!target || target.main || target.current) throw Error('只能删除其他的工作树，请刷新后重试')
      const dirty = target.prunable ? 0 : await git.dirty(target.path)
      // Without a branch, the worktree's HEAD may be all that keeps its commits.
      const others = s.worktrees.filter((w) => w !== target).map((w) => w.head)
      const named = (hash: string) => /[1-9a-f]/.test(hash)
      const lost = !target.branch && named(target.head) ? await git.unreferenced(path, target.head, others.filter(named)) : []
      const shown = lost.slice(0, 10)
      await confirm(
        win,
        dirty ? '删除工作树和其中未提交的改动？' : lost.length ? '删除工作树和只在其中的提交？' : '删除工作树？',
        [
          target.path,
          `分支：${target.branch || '（分离 HEAD）'}`,
          dirty
            ? `有 ${dirty} 个文件的改动或未跟踪文件还没提交，删除后无法恢复。`
            : lost.length
              ? '工作树里没有未提交的改动。'
              : '工作树是干净的。删除的是这个目录，分支和提交都会保留。',
          ...(lost.length
            ? [
                `有 ${lost.length} 个提交不在任何分支、标签或远程上，删除后会丢失。要保留请先为它们新建分支：`,
                ...shown,
                ...(lost.length > shown.length ? [`另有 ${lost.length - shown.length} 个提交未列出`] : []),
              ]
            : []),
        ].join('\n'),
        dirty > 0 || lost.length > 0,
      )
      run = { ...c, force: dirty > 0 }
    }
    /**
     * Asks before something that replaces files of the working tree, and says whether they can be brought back.
     * Returns whether the user accepted losing the ones too big to keep a copy of.
     */
    const losing = async (message: string, files: string[], detail: string[]) => {
      const big = await git.oversized(path, files)
      await confirm(
        win,
        message,
        [
          path,
          ...detail,
          big.length ? '以下文件过大，不留副本，丢弃后无法恢复：' : '现在的内容会留一份副本，可以在“找回”中恢复。',
          ...big,
        ].join('\n'),
        true,
      )
      return big.length > 0
    }
    if (c.op === 'discard')
      run = { ...c, lossy: await losing('丢弃以下文件的未暂存修改？', c.files, c.files) }
    if (c.op === 'patch' && c.mode === 'discard')
      run = { ...c, lossy: await losing('丢弃选中的未暂存修改？', [c.path], [`${c.path}（第 ${c.hunk + 1} 块）`]) }
    if (c.op === 'resolveOurs' || c.op === 'resolveTheirs') {
      const s = await readStatus(git, path, true)
      const { text, vars } = sideName(s.sides, c.op === 'resolveOurs' ? 'ours' : 'theirs')
      run = { ...c, lossy: await losing('这些冲突文件整个采用一方的版本？', c.files, [mt('采用：{name}', { name: mt(text, vars) }), ...c.files]) }
    }
    if (c.op === 'abort') {
      const s = await readStatus(git, path, true)
      const changed = s.changes.filter((f) => f.x !== '?').map((f) => f.path)
      run = { ...c, lossy: await losing('中止正在进行的合并、变基、拣选或还原？', changed, []) }
    }
    if (c.op === 'trashClear')
      await confirm(win, '清空这个仓库里丢弃的更改？', `${path}\n清空后无法恢复。`, true)
    if (c.op === 'removeRemote' || c.op === 'tagDelete')
      await confirm(
        win,
        { removeRemote: '移除远程配置和跟踪引用？', tagDelete: '删除本地标签？' }[c.op],
        path + '\n' + c.name,
        true,
      )
    if (c.op === 'delete' || c.op === 'deleteBranches') {
      // The main process looks for itself: a branch with work that is nowhere else is only deleted by force, and says so.
      const names = c.op === 'delete' ? [c.name] : c.names
      const open = await git.unmerged(path, names)
      const lost = open.flatMap((b) => b.commits)
      const shown = lost.slice(0, 10)
      await confirm(
        win,
        open.length ? '强制删除未合并的分支？' : c.op === 'delete' ? '删除本地分支？' : `删除 ${names.length} 个本地分支？`,
        [
          path,
          ...names,
          ...(open.length
            ? [
                `有 ${lost.length} 个提交还没有合并，强制删除会丢下它们。删错了可以在操作记录中撤销。`,
                ...shown,
                ...(lost.length > shown.length ? [`另有 ${lost.length - shown.length} 个提交未列出`] : []),
              ]
            : []),
        ].join('\n'),
        true,
      )
      run = { ...c, force: open.length > 0 }
    }
    if (c.op === 'stashDrop')
      await confirm(win, '删除这条储藏？无法撤销。', `${path}\nstash@{${c.index}}`, true)
    if (c.op === 'undoCommit') {
      const info = await git.execute(path, { op: 'commitInfo', rev: c.hash })
      const parents = info && typeof info === 'object' && 'parents' in info ? (info.parents as string[]) : undefined
      await confirm(
        win,
        '撤销最近一次提交？',
        [
          path,
          c.hash.slice(0, 8),
          '提交内的更改会保留在暂存区。',
          ...(parents?.length === 0 ? ['这是首个提交：撤销后分支回到还没有任何提交的状态。'] : []),
          ...((parents?.length ?? 0) > 1 ? ['这是合并提交：撤销后回到第一个父提交，合并关系不保留。'] : []),
          '如果这个提交已经推送，之后需要强制推送。',
        ].join('\n'),
      )
    }
    if (c.op === 'rebase') {
      const on = await readStatus(git, path)
      await confirm(
        win,
        '变基当前分支？',
        [
          path,
          `${on?.branch ?? ''} → ${c.onto}`,
          '当前分支上的提交会在目标之后重新应用，提交哈希会改变。如果这些提交已经推送，之后需要强制推送。遇到冲突时变基会停在中途，可在工作区继续或中止。',
        ].join('\n'),
      )
    }
    if (c.op === 'resetTo' && c.mode !== 'hard')
      await confirm(
        win,
        '把当前分支重置到这个提交？',
        [
          path,
          c.hash.slice(0, 8),
          c.mode === 'soft'
            ? '之后的提交会被撤掉，它们的更改保留在暂存区。'
            : '之后的提交会被撤掉，它们的更改保留在工作区，但不再暂存。',
          '如果撤掉的提交已经推送，之后需要强制推送。',
        ].join('\n'),
        true,
      )
    if (c.op === 'resetTo' && c.mode === 'hard') {
      const big = await git.oversized(path, await git.overwritten(path, c.hash))
      await confirm(
        win,
        '硬重置当前分支到这个提交？',
        [
          path,
          c.hash.slice(0, 8),
          '分支指向这个提交，暂存区和工作区都改成它的内容。',
          '未提交的改动会被丢弃，现在的内容会留一份副本，可以在“找回”中恢复。',
          ...(big.length ? ['以下文件过大，不留副本，丢弃后无法恢复：', ...big] : []),
          '如果撤掉的提交已经推送，之后需要强制推送。',
        ].join('\n'),
        true,
      )
      run = { ...c, lossy: big.length > 0 }
    }
    if (c.op === 'rewrite') {
      const counts = new Map<string, number>()
      for (const step of c.plan.steps) counts.set(step.action, (counts.get(step.action) ?? 0) + 1)
      const names: Record<string, string> = { pick: '保留', reword: '改说明', squash: '压缩', fixup: '并入', drop: '删除' }
      // The commits that change, by subject, so the dialog says which ones (a reorder alone moves only picks).
      const changed = c.plan.steps.filter((s) => s.action !== 'pick')
      const shownSteps = await Promise.all(
        changed.slice(0, 8).map(async (s) => {
          const info = await git.execute(path, { op: 'commitInfo', rev: s.hash }).catch(() => undefined)
          const subject = info && typeof info === 'object' && 'subject' in info ? String(info.subject) : ''
          return `  ${names[s.action]}  ${s.hash.slice(0, 8)} ${subject}`
        }),
      )
      if (changed.length > 8) shownSteps.push(`  …另有 ${changed.length - 8} 个`)
      await confirm(
        win,
        '整理当前分支的提交？',
        [
          path,
          `${c.plan.steps.length} 个提交：` + [...counts].map(([a, n]) => `${names[a]} ${n}`).join('，'),
          ...shownSteps,
          '提交哈希会改变，已推送的提交改写后需要强制推送。完成后可在操作记录中撤销。',
        ].join('\n'),
        c.plan.steps.some((s) => s.action === 'drop'),
      )
    }
    if (c.op === 'splitCommit')
      await confirm(
        win,
        '拆分这个提交？',
        [path, c.hash.slice(0, 8) + ` → ${c.groups.length} 个提交`, '文件内容不变，提交哈希会改变，已推送的提交拆分后需要强制推送。完成后可在操作记录中撤销。'].join('\n'),
      )
    if (c.op === 'undo') {
      const log = await git.execute(path, { op: 'undoLog' })
      const entry = Array.isArray(log) ? (log as { id: string; op: string; refs: { name: string; before: string; after: string }[] }[]).find((e) => e.id === c.id) : undefined
      if (!entry) throw Error('这条操作记录已不存在，请刷新')
      await confirm(
        win,
        '撤销这次操作？',
        [
          path,
          ...entry.refs.map((r) => `${r.name.replace(/^refs\/heads\//, '')}：${r.after.slice(0, 8) || '（无）'} → ${r.before.slice(0, 8) || '（删除）'}`),
          '如果撤掉的提交已经推送，之后需要强制推送。',
          '撤销本身也会记入操作记录，可以再撤销回来。',
        ].join('\n'),
      )
    }
    if (c.op === 'undoClear')
      await confirm(win, '清空这个仓库的操作记录？', `${path}\n清空后无法恢复，之前的操作也不能再撤销。`, true)
    if (c.op === 'pushTo')
      await confirm(win, '推送到这个提交为止？', `${path}\n${c.hash.slice(0, 8)} → ${c.remote}/${c.branch}\n只做快进推送，不会覆盖远程上的提交。`)
    if (c.op === 'pushTag')
      await confirm(win, '推送标签到远程？', `${path}\n${c.name} → ${c.remote}`)
    if (c.op === 'pushBranch')
      await confirm(
        win,
        c.force ? '强制推送分支？' : '推送分支？',
        [
          path,
          `${c.name} → ${c.remote}`,
          c.force
            ? '远程分支上本地没有的提交会被覆盖。若有人在你上次 Fetch 之后推送过，Git 会拒绝，不会丢失他们的提交。'
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
        !!c.force,
      )
    if (c.op === 'deleteRemoteBranch')
      await confirm(
        win,
        '删除远程分支？',
        `${path}\n${c.name}\n其他人将无法再从远程获取这个分支。若它在你上次 Fetch 之后有新提交，Git 会拒绝删除。`,
        true,
      )
    if (c.op === 'tagDeleteRemote') {
      // Asking the remote can take a while: it shows as work, with its cancel button, until the question.
      underWay(true)
      const found = await git.execute(path, { op: 'remoteTags', remote: c.remote, names: [c.name] })
      underWay(false)
      if (!Array.isArray(found) || !found.length) throw Error('远程没有这个标签')
      await confirm(
        win,
        '删除远程标签？',
        `${path}\n${c.name} @ ${c.remote}\n其他人将无法再从远程获取这个标签；已经拉取过的人本地仍保留它。若它在刚才查看之后被改动，Git 会拒绝删除。`,
        true,
      )
    }
    if (c.op === 'push') {
      const before = await readStatus(git, path)
      if (before.detached)
        throw Error('请先切换到本地分支')
      const target = before.upstream.startsWith(c.remote + '/')
        ? before.upstream
        : c.remote + '/' + before.branch
      // A push approved in a batch dialog goes ahead once, if nothing about it changed since.
      // A batch approval is the user's own click: an agent never spends one.
      const approved = agent ? undefined : pushApprovals.get(id)
      if (!agent) pushApprovals.delete(id)
      if (
        !approved ||
        approved.until < Date.now() ||
        approved.remote !== c.remote ||
        approved.head !== before.head ||
        approved.branch !== before.branch ||
        approved.upstream !== before.upstream
      )
        await confirm(
          win,
          '推送当前分支？',
          [agent ? '这次推送由外部 Agent（MCP）发起。' : '', path, before.branch + ' → ' + target, before.upstream ? '' : '首次推送将设置上游。']
            .filter(Boolean)
            .join('\n'),
        )
      // Answered: the second look at the branch and the push itself show as work from here.
      underWay(true)
      const now = await readStatus(git, path)
      if (
        now.head !== before.head ||
        now.branch !== before.branch ||
        now.upstream !== before.upstream
      )
        throw Error('分支状态已变化，请重新确认')
    }
    undoLimits.keep = store.value.prefs.undoKeep
    undoLimits.days = store.value.prefs.undoDays
    if (write) {
      signal.throwIfAborted()
      if (repository(id).path !== path) throw Error('仓库已切换')
      await checkRoot(git, path)
    }
    // Every question has been answered: only now do the page and the taskbar show progress.
    underWay(true)
    const result = await git.execute(path, run)
    if (
      c.op === 'diff' &&
      typeof result === 'string' &&
      (result.length > 2000000 || result.split('\n', 10002).length > 10000)
    )
      throw Error('差异超过 2 百万字符或 10000 行，请在本地编辑器查看')
    return result
  }, write || networkOps.has(c.op) ? { op: c.op, network: networkOps.has(c.op), asks: true } : undefined, lock)
    .then(
      (result) => {
        if (write) {
          invalidateRefs()
          if (started) finished(id, c.op, started, undefined)
        }
        return result
      },
      (error) => {
        if (write) {
          invalidateRefs()
          // Cancelling the question is not a failure to flash the taskbar for.
          if (started) finished(id, c.op, started, error)
        }
        throw error
      },
    )
}
