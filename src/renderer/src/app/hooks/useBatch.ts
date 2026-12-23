import { useState } from 'react'
import type { BatchOp, Step } from '@shared/batch'
import type { Notice } from '@/ui/Toast'
import { opName } from '@/git/ops'
import type { BatchResult } from '@/features/overview'
import type { GitWrite } from './useGitWrite'

/** The batch summary line: one template per combination, so every part translates as a whole. */
function batchText(auto: boolean, bad: number, skipped: number): string {
  const mode = auto ? '自动' : '批量'
  if (bad && skipped) return `${mode} {op}：成功 {ok} 个，失败 {bad} 个，跳过 {skipped} 个`
  if (bad) return `${mode} {op}：成功 {ok} 个，失败 {bad} 个`
  if (skipped) return `${mode} {op}：成功 {ok} 个，跳过 {skipped} 个`
  return `${mode} {op}：成功 {ok} 个`
}

/** Fetch, Pull or Push in many repositories at once, with the outcome of the last run in each. */
export function useBatch({ exec, withPrefs }: GitWrite, { notify, showOverview }: { notify: (n: Notice) => void; showOverview: () => void }) {
  const [results, setResults] = useState<Record<string, BatchResult>>({})
  /**
   * Runs a planned batch: every repository at once, with the main process keeping at most four
   * on the network. A failure stays in its row; the rest carry on.
   */
  async function runBatch(op: BatchOp, steps: Step[], auto = false) {
    const go = steps.filter((s) => s.command)
    setResults((prev) => {
      const next = { ...prev }
      for (const s of steps)
        if (s.command) next[s.repo.id] = { op, state: 'running' }
        else if (!auto) next[s.repo.id] = { op, state: 'skipped', message: s.skip }
      return next
    })
    if (!go.length) {
      if (!auto) notify({ message: '没有可以 {op} 的仓库', vars: { op: opName(op) } })
      return
    }
    const outcomes = await Promise.all(
      go.map(async (s) => {
        const c = s.command!
        // Batch Pull always stays fast-forward only; the Fetch prune preference still applies.
        const r = await exec(c.op === 'fetch' ? withPrefs(c) : c, s.repo.id, true)
        setResults((prev) => ({
          ...prev,
          [s.repo.id]: r.error === undefined ? { op, state: 'ok' } : { op, state: 'failed', message: r.error },
        }))
        return r.error === undefined
      }),
    )
    const bad = outcomes.filter((ok) => !ok).length
    const skipped = steps.length - go.length
    if (!auto || bad)
      notify({
        message: batchText(auto, bad, skipped && !auto ? skipped : 0),
        vars: { op: opName(op), ok: go.length - bad, bad, skipped },
        tone: bad ? 'error' : undefined,
        action: bad ? ['查看总览', showOverview] : undefined,
      })
  }
  return { results, runBatch }
}
