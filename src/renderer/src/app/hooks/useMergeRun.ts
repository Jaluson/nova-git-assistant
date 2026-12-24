import { type RefObject, useEffect, useState } from 'react'
import type { Command } from '@shared/ipc'
import type { Notice } from '@/ui/Toast'
import type { GitWrite } from './useGitWrite'

/** A run of merges into one branch. `branches[0]` is the one being chosen now; `done` went in before it. */
type MergeRun = { id: string; into: string; branches: string[]; done: number; total: number }

/** Merges into the current branch of the repository `id`, choosing commits, one branch after another. */
export function useMergeRun({ id, current, write, notify }: { id: string; current: RefObject<string>; write: GitWrite['write']; notify: (n: Notice) => void }) {
  const [merging, setMerging] = useState<MergeRun>()
  // The merge picker belongs to the repository it was opened in; switching away closes it for good.
  useEffect(() => setMerging(undefined), [id])
  /** Ends a merge run. A single merge already reports its own failure; a batch says how far it got. */
  function endMerge(m: MergeRun, stop?: 'failed' | 'cancelled') {
    // Not one that was started while this one was still being written.
    setMerging((now) => (now === m ? undefined : now))
    if (m.total < 2) return
    if (stop === 'failed')
      notify({
        message: '已合并 {done} 个；{branch} 失败，未处理：{rest}',
        vars: { done: m.done, branch: m.branches[0]!, rest: m.branches.slice(1).join('、') || '无' },
        tone: 'error',
      })
    else if (stop === 'cancelled')
      notify({ message: '已合并 {done} 个；已取消其余 {count} 个', vars: { done: m.done, count: m.branches.length } })
    else notify({ message: '已合并 {done} 个分支到 {into}', vars: { done: m.done, into: m.into } })
  }
  /** Runs the merge the picker confirmed. A batch opens the next branch's picker once one goes in; a failure stops it. */
  async function mergeConfirmed(c: Command) {
    const m = merging
    if (!m) return
    setMerging(undefined)
    let declined = false
    if ((await write(c, m.id, () => (declined = true))) === null) return endMerge(m, declined ? 'cancelled' : 'failed')
    const next = { ...m, branches: m.branches.slice(1), done: m.done + 1 }
    if (!next.branches.length) return endMerge({ ...m, done: m.done + 1 })
    if (current.current === m.id) return setMerging((now) => now ?? next)
    // The user went to another repository while this merge ran: the rest is not started there, and the notice says so.
    notify({
      message: '已合并 {done} 个；已切换仓库，未处理：{rest}',
      vars: { done: next.done, rest: next.branches.join('、') },
    })
  }
  /** Moves past the branch whose picker is open, without merging it. */
  function mergeSkip() {
    if (merging) setMerging({ ...merging, branches: merging.branches.slice(1) })
  }
  function mergeCancel() {
    if (merging) endMerge(merging, 'cancelled')
  }
  return { merging, setMerging, mergeConfirmed, mergeSkip, mergeCancel }
}
