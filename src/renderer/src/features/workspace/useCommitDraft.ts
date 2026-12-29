import { useCallback, useEffect, useRef, useState } from 'react'
import type { AiPhase, AiSent } from '@shared/ai'
import { DECLINED } from '@shared/ask'
import { errorText } from '@/git/session'

export type CommitDraftState =
  | { status: 'idle' }
  | {
      status: AiPhase | 'review' | 'stopped' | 'failed'
      job: string
      initialText: string
      text: string
      elapsedSeconds: number
      truncated?: boolean
      /** What went to the provider, as soon as it is known. */
      sent?: AiSent
      error?: string
    }

type ActiveStatus = 'reading' | 'waiting' | 'writing'
type Job = {
  id: string
  initialText: string
  startedAt: number
  status: ActiveStatus
  text: string
  elapsedSeconds: number
  truncated?: boolean
  sent?: AiSent
  frame?: number
  timer?: number
  unsubscribe?: () => void
}

const active = (status: CommitDraftState['status']) => status === 'reading' || status === 'waiting' || status === 'writing'
const elapsed = (job: Job) => Math.round((performance.now() - job.startedAt) / 100) / 10

export function useCommitDraft() {
  const [state, setState] = useState<CommitDraftState>({ status: 'idle' })
  const current = useRef<Job | undefined>(undefined)

  const snapshot = useCallback(
    (job: Job, status: CommitDraftState['status'] = job.status): CommitDraftState => ({
      status,
      job: job.id,
      initialText: job.initialText,
      text: job.text,
      elapsedSeconds: job.elapsedSeconds,
      truncated: job.truncated,
      sent: job.sent,
    }),
    [],
  )

  const clearJob = useCallback((job: Job) => {
    if (job.frame !== undefined) cancelAnimationFrame(job.frame)
    if (job.timer !== undefined) window.clearInterval(job.timer)
    job.unsubscribe?.()
    job.frame = undefined
    job.timer = undefined
    job.unsubscribe = undefined
  }, [])

  const schedule = useCallback((job: Job) => {
    if (job.frame !== undefined || current.current !== job) return
    job.frame = requestAnimationFrame(() => {
      job.frame = undefined
      if (current.current === job) setState(snapshot(job))
    })
  }, [snapshot])

  const stop = useCallback(() => {
    const job = current.current
    if (!job) return
    job.elapsedSeconds = elapsed(job)
    current.current = undefined
    clearJob(job)
    setState(snapshot(job, 'stopped'))
    void window.nova.ai({ op: 'cancel', job: job.id }).catch(() => undefined)
  }, [clearJob, snapshot])

  const start = useCallback(
    async (options: { repo: string; amend: boolean; lint: boolean; text: string; host: Element | null; needsSetup: () => void }) => {
      if (current.current) return
      const job: Job = {
        id: crypto.randomUUID(),
        initialText: options.text,
        startedAt: performance.now(),
        status: 'reading',
        text: '',
        elapsedSeconds: 0,
      }
      current.current = job
      setState(snapshot(job))
      job.unsubscribe = window.nova.onAiProgress((progress) => {
        if (current.current !== job || progress.job !== job.id) return
        job.status = progress.phase
        if (progress.sent) job.sent = progress.sent
        if (progress.text !== undefined) job.text = progress.text
        schedule(job)
      })
      job.timer = window.setInterval(() => {
        // The form is gone for good (its repository was closed): nothing is left to write for.
        if (options.host && !options.host.isConnected) return stop()
        const seconds = elapsed(job)
        if (current.current !== job || seconds === job.elapsedSeconds) return
        job.elapsedSeconds = seconds
        schedule(job)
      }, 500)

      try {
        const reply = await window.nova.ai({ op: 'commit', repo: options.repo, amend: options.amend, lint: options.lint, job: job.id })
        if (current.current !== job) return
        if (reply.needsSetup) {
          current.current = undefined
          clearJob(job)
          setState({ status: 'idle' })
          options.needsSetup()
          return
        }
        if (!reply.draft) throw new Error('模型没有给出内容')
        job.elapsedSeconds = elapsed(job)
        job.text = reply.draft.message
        job.truncated = reply.draft.truncated
        current.current = undefined
        clearJob(job)
        setState(snapshot(job, 'review'))
      } catch (cause) {
        if (current.current !== job) return
        job.elapsedSeconds = elapsed(job)
        current.current = undefined
        clearJob(job)
        const error = errorText(cause)
        if (error === DECLINED) setState({ status: 'idle' })
        else {
          setState({ ...snapshot(job, 'failed'), error } as CommitDraftState)
        }
      }
    },
    [clearJob, schedule, snapshot, stop],
  )

  const clear = useCallback(() => {
    const job = current.current
    if (job) {
      current.current = undefined
      clearJob(job)
      void window.nova.ai({ op: 'cancel', job: job.id }).catch(() => undefined)
    }
    setState({ status: 'idle' })
  }, [clearJob])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !current.current) return
      // A menu or dialog that is open takes Escape for itself.
      if (document.querySelector('[role="menu"], [role="dialog"], dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      stop()
    }
    window.addEventListener('keydown', onKeyDown)
    // Only the listener: this also runs when the page goes behind another one, where the request goes on.
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [stop])

  return { state, start, stop, clear, running: active(state.status) }
}
