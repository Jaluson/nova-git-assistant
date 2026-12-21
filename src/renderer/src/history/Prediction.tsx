// Owner: R6. The conflict prediction of an operation: clean, or the files that would conflict.
import { useEffect, useState } from 'react'
import { CircleCheck, CircleHelp, TriangleAlert } from 'lucide-react'
import type { Command, Prediction as Result } from '../../../shared/ipc'
import { T } from '../i18n'
import { errorText } from '../session'
import { stagger } from './motion'
import type { Shared } from './types'
import '../styles/history-rewrite.css'

/** What `predict` is asked about: a cherry-pick, revert, merge, rebase or a rewrite plan. */
export type PredictWhat = Extract<Command, { op: 'predict' }>['what']

type State = { result?: Result; error?: string }

/**
 * Shows what a prediction found. Give `result` when the caller has the prediction already (the rebase panel gets it
 * with its preview); otherwise it is asked for `what`, and an older answer never replaces the newer question's.
 */
export function Prediction({ shared, what, result }: { shared: Shared; what?: PredictWhat; result?: Result }) {
  const key = what ? JSON.stringify(what) : ''
  const [state, setState] = useState<State & { key: string }>()
  useEffect(() => {
    if (result || !what) return
    let active = true
    window.nova.run(shared.id, { op: 'predict', what }).then(
      (r) => active && setState({ key, result: r }),
      (e) => active && setState({ key, error: errorText(e) }),
    )
    return () => {
      active = false
    }
    // `what` is read through `key`: a new object with the same content is the same question. HEAD moving asks again.
  }, [shared.id, shared.status.head, key, result])
  const now: State | undefined = result ? { result } : state?.key === key ? state : undefined

  if (!now)
    return (
      <div className="hx-pd" data-testid="prediction" data-state="loading" role="status">
        <span className="spinner" aria-hidden="true" />
        <T>正在试算是否会冲突…</T>
      </div>
    )
  if (now.error)
    return (
      <div className="hx-pd" data-testid="prediction" data-state="error" role="status">
        <CircleHelp aria-hidden="true" />
        <span>
          <T vars={{ error: now.error }}>{'无法试算冲突：{error}'}</T>
        </span>
      </div>
    )
  const r = now.result!
  if (!r.available)
    return (
      <div className="hx-pd" data-testid="prediction" data-state="unavailable" role="status">
        <CircleHelp aria-hidden="true" />
        <span>
          <T>这个 Git 版本无法预先判断冲突（需要 2.40 或更高版本）。</T>
        </span>
      </div>
    )
  if (r.clean && !r.conflicts.length)
    return (
      <div className="hx-pd" data-testid="prediction" data-state="clean" role="status">
        <CircleCheck aria-hidden="true" />
        <span>
          <T>预计不会产生冲突</T>
        </span>
      </div>
    )
  return (
    <div className="hx-pd" data-testid="prediction" data-state="conflicts" role="status">
      <div className="hx-pd-head">
        <TriangleAlert aria-hidden="true" />
        <T vars={{ count: r.conflicts.length }}>{'预计有 {count} 个文件会冲突'}</T>
      </div>
      {/* The files come in 30ms apart; under reduced motion the stylesheet shows them all at once. */}
      <ul className="hx-pd-files">
        {r.conflicts.map((c, i) => (
          <li key={c.path + ':' + (c.step ?? '')} className="hx-pd-file" style={stagger(i)}>
            <span className="hx-pd-path" title={c.path}>
              {c.path}
            </span>
            {c.step !== undefined && (
              <small>
                <T vars={{ step: c.step + 1 }}>{'第 {step} 步'}</T>
              </small>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
