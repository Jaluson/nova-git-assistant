import { useRef } from 'react'
import { DECLINED } from '@shared/ask'
import type { Vars } from '@shared/i18n'
import type { Command } from '@shared/ipc'
import { isUnlogged } from '@shared/results'
import { celebrate, type Mark, stopEffects } from '@/motion/celebrate'
import { expectRemoval } from '@/motion/flip'
import type { Notice } from '@/ui/Toast'
import { opName } from '@/git/ops'
import { addLog, clearProgress, errorText } from '@/git/session'
import { api } from '../bridge'
import { type RepoSessions, switches } from './useRepoSessions'

/** Writes whose success notice offers to undo them from the operation log. */
const undoOffered = new Set(['rewrite', 'splitCommit', 'resetTo', 'cherryPick', 'revert', 'rebase', 'merge', 'checkout', 'undo'])
/** Writes that keep a copy of what they replace (see trash.ts); the notice afterwards offers it back. */
const restoreOffered = new Set(['discard', 'patch', 'resolveOurs', 'resolveTheirs', 'resolveText', 'abort', 'trashRestore'])
/** Writes whose result says more than that they ran (stopped at a conflict, branches not moved): it is shown. */
const resultShown = new Set(['rewrite', 'splitCommit'])
/** Writes that remove or clear something away: the rows that go with them crumble. */
const removes = new Set<Command['op']>(['discard', 'delete', 'deleteBranches', 'pruneMerged', 'deleteRemoteBranch', 'tagDelete', 'stashDrop', 'removeRemote', 'worktreeRemove'])
/**
 * The rare, weighty writes whose success is marked, and the control it is marked on. All of them fail when they stop part
 * way (a conflict, a refused push), so none is marked unless it went through.
 */
const marked: Partial<Record<Command['op'], Mark>> = {
  commit: 'commit',
  push: 'push',
  merge: 'branch',
  rebase: 'branch',
  continue: 'branch',
}
export const pullHints = {
  ff: '快进拉取上游提交',
  merge: '拉取上游提交，分叉时合并',
  rebase: '拉取上游提交，分叉时变基',
}

/** Git commands that change a repository: one at a time in each, with notices that offer to undo them. */
export function useGitWrite(
  sessions: RepoSessions,
  { notify, showLog, t }: { notify: (n: Notice) => void; showLog: () => void; t: (template: string, vars?: Vars) => string },
) {
  const { state, id, prefs, sums, fail, problem, setRunning, refresh, nameOf, current, summaryIds, cancelRead, locks, manageLock, slowRef } = sessions
  const log = addLog
  /** The refresh of the repository open now, which may have changed since a command began. */
  const latestRefresh = useRef(refresh)
  latestRefresh.current = refresh
  /** A status read slower than 1.5 s offers Git's speedups once per repository and session. */
  const offered = useRef(new Set<string>())
  /**
   * Runs a Git command in a repository (the open one unless `rid` says otherwise). Each repository
   * runs one command at a time; other repositories are not held up. A quiet run (batch operations)
   * reports failure only in its result and the log, since the overview shows it in the row.
   */
  async function exec(c: Command, rid: string, quiet = false): Promise<{ output?: string; error?: string }> {
    // Switching tabs changes no list, and a write names its repository: a step begun before the switch (the commit
    // after its staging) goes on. The other list actions hold writes back, and say so.
    if (!rid || (manageLock.current && !switches(manageLock.current))) {
      const error = '正在处理仓库列表，请稍后再试'
      if (rid && !quiet) notify({ message: error })
      return { error }
    }
    const repo = nameOf(rid),
      label = opName(c.op)
    if (locks.current[rid]) {
      const vars = { op: opName(locks.current[rid]) }
      if (!quiet) notify({ message: '{repo} 正在{op}，请等它完成后再试', vars: { repo, ...vars } })
      return { error: t('{repo} 正在{op}，请等它完成后再试', { repo, ...vars }) }
    }
    locks.current[rid] = c.op
    setRunning((r) => ({ ...r, [rid]: label }))
    if (rid === current.current) {
      cancelRead()
      if (!quiet) fail('')
    }
    clearProgress(rid)
    log('{repo} · {label}', 'info', { repo, label })
    try {
      const result = await api.run(rid, c)
      const output = typeof result === 'string' ? result : ''
      log('{repo} · {label} 完成 {output}', 'info', { repo, label, output })
      return { output }
    } catch (e) {
      stopEffects()
      const error = errorText(e)
      // Cancel on the question before the command: nothing happened and nothing failed, so nothing is announced.
      if (error === DECLINED) {
        log('{repo} · {label} 已取消', 'info', { repo, label })
        return { error }
      }
      if (quiet) addLog('{repo} · {label} 失败\n{error}', 'error', { repo, label, error })
      else if (rid === current.current) problem(e)
      else {
        // A repository in the background: a notice, not the banner that belongs to the open one.
        addLog('{repo} · {label} 失败\n{error}', 'error', { repo, label, error })
        notify({
          message: '{repo} · {label} 失败',
          vars: { repo, label },
          tone: 'error',
          action: ['查看日志', showLog],
        })
      }
      return { error }
    } finally {
      delete locks.current[rid]
      setRunning((r) => {
        const next = { ...r }
        delete next[rid]
        return next
      })
      clearProgress(rid)
      if (rid === current.current) void latestRefresh.current(false)
      if (rid !== current.current || summaryIds.current.has(rid)) void sums.reload([rid])
    }
  }
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  slowRef.current = (rid, ms, s) => {
    if (ms < 1500 || s.speedup.untrackedCache || offered.current.has(rid)) return
    offered.current.add(rid)
    const name = state?.repos.find((r) => r.id === rid)?.name ?? '这个仓库'
    notify({
      message: '读取 {name} 的状态用了 {seconds} 秒，开启 Git 加速后会快很多',
      vars: { name, seconds: (ms / 1000).toFixed(1) },
      action: ['开启加速', () => void write({ op: 'speedup', enable: true }, rid)],
    })
  }
  /** Applies the Fetch prune and Pull mode preferences to commands that leave them unset. */
  function withPrefs(c: Command): Command {
    if (c.op === 'fetch' && c.prune === undefined) return { ...c, prune: !!prefsRef.current?.prune }
    if (c.op === 'pull' && !c.mode) return { ...c, mode: prefsRef.current?.pullMode ?? 'ff' }
    return c
  }
  /**
   * Runs a Git command; resolves to Git's output, or null when it did not run through. `onDeclined` tells a
   * caller that counts failures that this one was cancelled at its question instead.
   */
  async function write(c: Command, rid = id, onDeclined?: () => void): Promise<string | null> {
    const started = Date.now()
    const r = await exec(withPrefs(c), rid)
    if (r.error === DECLINED) onDeclined?.()
    if (r.error === undefined) {
      if (removes.has(c.op) && rid === current.current) expectRemoval()
      const mark = marked[c.op]
      // Only for what is on screen: a repository in the background says so with its notice.
      if (mark && rid === current.current) celebrate(mark)
      // Any other write still says when it could not be written to the operation log.
      const said = resultShown.has(c.op) ? r.output : r.output?.split('\n').find(isUnlogged)
      if (undoOffered.has(c.op)) void offerUndo(c.op, rid, started, said)
      else if (said) notify({ message: said })
    }
    if (r.error === undefined && restoreOffered.has(c.op) && !(c.op === 'patch' && c.mode !== 'discard')) void offerRestore(c.op, rid, started)
    return r.error === undefined ? (r.output ?? '') : null
  }
  /**
   * Says a recorded write is done, with a button that undoes exactly the log entry it made (after an undo, that is
   * the redo). A later write does not change what the button undoes; the main process refuses it once it no longer can.
   */
  async function offerUndo(op: Command['op'], rid: string, started: number, said?: string) {
    const entry = await api.run(rid, { op: 'undoLog' }).then(
      (log) => log[0],
      () => undefined,
    )
    const label = said ? { message: said } : { message: '{label} 完成', vars: { label: opName(op) } }
    // A write that moved nothing made no entry: the newest one is then an older operation's.
    if (!entry || entry.op !== op || entry.time < started) return notify(label)
    notify({ ...label, action: [op === 'undo' ? '重做' : '撤销', () => void undoEntry(rid, entry.id)] })
  }
  /** Says files were replaced, with a button that puts the copy made just before back. Silent when nothing was lost. */
  async function offerRestore(op: Command['op'], rid: string, started: number) {
    const entry = await api.run(rid, { op: 'trashLog' }).then(
      (list) => list[0],
      () => undefined,
    )
    if (!entry || ![op, op + 'Staged'].includes(entry.op) || entry.time < started) {
      if (op === 'trashRestore') notify({ message: '已恢复丢弃的更改' })
      return
    }
    notify({
      message: op === 'trashRestore' ? '已恢复；文件里更新的改动也留了副本' : '{label} 完成，原内容留有副本',
      vars: { label: opName(op) },
      action: ['恢复', () => void write({ op: 'trashRestore', id: entry.id }, rid)],
    })
  }
  /** Undoes one operation log entry of a repository (the main process confirms first and shows what moves). */
  async function undoEntry(rid: string, id: string) {
    try {
      const entry = (await api.run(rid, { op: 'undoLog' })).find((e) => e.id === id)
      if (!entry) return notify({ message: '这条操作记录已不存在，请刷新', tone: 'error' })
      if (!entry.undoable) return notify({ message: entry.reason ?? '这次操作已无法撤销', tone: 'error' })
      await write({ op: 'undo', id }, rid)
    } catch (e) {
      notify({ message: '读取操作记录失败 {error}', vars: { error: errorText(e) }, tone: 'error' })
    }
  }
  return { exec, write, withPrefs }
}
export type GitWrite = ReturnType<typeof useGitWrite>
