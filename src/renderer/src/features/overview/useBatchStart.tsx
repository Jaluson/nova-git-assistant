import { useState } from 'react'
import { DECLINED } from '@shared/ask'
import { type BatchOp, planBatch, type Step } from '@shared/batch'
import type { Repo, Summary } from '@shared/ipc'
import { T } from '@/lib/i18n'
import { Dialog } from '@/ui/Dialog'
import { errorText } from '@/git/session'

const api = window.nova

type Options = {
  summaries: Record<string, Summary | undefined>
  missing: readonly string[]
  running: Record<string, string>
  runBatch: (op: BatchOp, steps: Step[]) => void
  onError: (message: string) => void
}

/** Starts a batch Fetch, Pull or Push, asking first about the two that change branches. */
export function useBatchStart(o: Options) {
  const [asking, ask] = useState<{ op: BatchOp; steps: Step[] }>()
  async function start(op: BatchOp, repos: readonly Repo[], publish = false) {
    const steps = planBatch(op, repos, o.summaries, o.missing, o.running, publish)
    // Fetch only reads from remotes; Pull and Push change branches, so they show their plan first.
    if (op === 'fetch' || !steps.some((s) => s.command)) return o.runBatch(op, steps)
    if (op === 'pull') return ask({ op, steps })
    // Push: the main process lists every branch and target in one system dialog and approves them. A branch without an
    // upstream is not on that list; its push asks by itself.
    const go = steps.filter((s) => s.command && o.summaries[s.repo.id]?.upstream)
    let approved: string[] = []
    try {
      if (go.length)
        approved = await api.approvePush(go.map((s) => ({ id: s.repo.id, remote: (s.command as { remote: string }).remote })))
    } catch (e) {
      const message = errorText(e)
      if (message !== DECLINED) o.onError(message)
      return
    }
    o.runBatch(
      op,
      steps.map((s) => (go.includes(s) && !approved.includes(s.repo.id) ? { repo: s.repo, skip: '状态已变化，未推送' } : s)),
    )
  }
  const dialog = asking && (
    <Confirm
      {...asking}
      close={() => ask(undefined)}
      run={() => {
        o.runBatch(asking.op, asking.steps)
        ask(undefined)
      }}
    />
  )
  return { start, dialog }
}

/** Lists what a batch Pull will do in each repository, and what it leaves out and why. */
function Confirm({ op, steps, close, run }: { op: BatchOp; steps: Step[]; close: () => void; run: () => void }) {
  const go = steps.filter((s) => s.command)
  const skip = steps.filter((s) => !s.command)
  const label = op === 'push' ? 'Push' : 'Pull'
  return (
    <Dialog title="批量 {op}" vars={{ op: label }} close={close}>
      <div className="pad ov-confirm">
        <p>
          {op === 'push' ? (
            <T vars={{ count: go.length }}>{'将把下列 {count} 个仓库的当前分支推送到各自的上游。'}</T>
          ) : (
            <T vars={{ count: go.length }}>{'将在下列 {count} 个仓库快进拉取上游提交，不会产生合并提交。'}</T>
          )}
        </p>
        <ul className="ov-plan">
          {go.map((s) => (
            <li key={s.repo.id}>
              <strong>{s.repo.name}</strong>
              <span>{s.detail}</span>
            </li>
          ))}
        </ul>
        {!!skip.length && (
          <details>
            <summary>
              <T vars={{ count: skip.length }}>{'跳过 {count} 个仓库'}</T>
            </summary>
            <ul className="ov-plan">
              {skip.map((s) => (
                <li key={s.repo.id}>
                  <strong>{s.repo.name}</strong>
                  <span>{s.skip}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <footer>
          <button type="button" className="secondary" onClick={close}>
            <T>取消</T>
          </button>
          <button type="button" className="primary" onClick={run}>
            <T vars={{ op: label, count: go.length }}>{'{op} {count} 个仓库'}</T>
          </button>
        </footer>
      </div>
    </Dialog>
  )
}
