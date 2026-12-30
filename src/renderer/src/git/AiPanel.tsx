// What a model answers on request, shown where it was asked: an explanation, a review or a suggested merge.
import { type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { IconClose, IconEye, IconSparkle } from '@/icons'
import type { AiPhase, AiReply, AiRequest } from '@shared/ai'
import { DECLINED } from '@shared/ask'
import { T, useTx } from '@/lib/i18n'
import { single } from '@/lib/press'
import { useMorph } from '@/motion/morph'
import { EASE, MOTION, reducedMotion, scrollBehavior } from '@/motion/timing'
import { CopyButton } from '@/ui/CopyButton'
import { tip } from '@/ui/Tooltip'
import { AiPreview, type Previewed } from './AiPreview'
import { inlineCode } from './commitMessage'
import { Ui } from './services'
import { errorText } from './session'

type Answer = {
  status: 'running' | 'done' | 'stopped' | 'failed' | 'unsent'
  phase: AiPhase
  text: string
  reply?: AiReply
  error?: string
}
const asked: Answer = { status: 'running', phase: 'reading', text: '' }
const ended = { stopped: '生成已停止', failed: '生成失败', unsent: '没有发送' }
const phases: Record<AiPhase, string> = { reading: '正在读取改动', waiting: '正在等待 AI', writing: '正在回答' }

/** Asks as soon as it appears. It is keyed by what it is about, so another subject starts a new one. */
export function AiPanel({
  title,
  request,
  close,
  result,
  live,
  working,
}: {
  title: string
  request: (job: string) => AiRequest
  close: () => void
  /** Draws a finished reply in place of its text, which is then not shown while it arrives either. */
  result?: (reply: AiReply) => ReactNode
  /** With `result`: what to show of the answer until it is whole. */
  live?: (text: string) => string
  /** Told while the answer is on its way, so what asked can show it too. */
  working?: (now: boolean) => void
}) {
  const t = useTx()
  const ui = useContext(Ui)!
  const morph = useMorph()
  const [answer, setAnswer] = useState(asked)
  const [shown, show] = useState<Previewed>()
  const root = useRef<HTMLDivElement>(null)
  const running = useRef<{ id: string; off: () => void; timer: number }>(undefined)
  const started = useRef(false)

  /** Folds the panel away, then closes: what follows it moves up rather than jumps. */
  const leave = () => {
    const el = root.current
    if (!el || reducedMotion() || typeof el.animate !== 'function') return close()
    el.inert = true
    el.style.overflow = 'clip'
    const fold = el.animate(
      [
        { height: `${el.offsetHeight}px`, opacity: 1 },
        { height: '0px', opacity: 0, paddingBlock: 0, marginBlock: 0 },
      ],
      { duration: MOTION.exit, easing: EASE, fill: 'forwards' },
    )
    // Without a frame drawn an animation never ends; the panel still has to go.
    void Promise.race([fold.finished, new Promise((done) => setTimeout(done, MOTION.exit * 2))]).then(close, close)
  }
  const end = (cancel: boolean) => {
    const job = running.current
    if (!job) return
    running.current = undefined
    job.off()
    window.clearInterval(job.timer)
    if (cancel) void window.nova.ai({ op: 'cancel', job: job.id }).catch(() => undefined)
  }
  async function start() {
    end(true)
    setAnswer(asked)
    const id = crypto.randomUUID()
    const host = root.current
    const off = window.nova.onAiProgress((p) => {
      if (p.job === id && running.current?.id === id) setAnswer((now) => ({ ...now, phase: p.phase, text: p.text ?? now.text }))
    })
    // Gone for good (another file or commit was picked): nothing is left to answer to. A view that is only kept out of
    // sight stays connected, and its request goes on.
    const timer = window.setInterval(() => !host?.isConnected && end(true), 500)
    running.current = { id, off, timer }
    try {
      const reply = await window.nova.ai(request(id))
      if (running.current?.id !== id) return
      end(false)
      if (reply.needsSetup) {
        close()
        ui.setUpAi()
      } else setAnswer((now) => ({ ...now, status: 'done', reply, text: reply.answer?.text ?? now.text }))
    } catch (cause) {
      if (running.current?.id !== id) return
      end(false)
      const error = errorText(cause)
      // Said no to sending: the panel stays, so what would have gone can be read first.
      if (error === DECLINED) setAnswer((now) => ({ ...now, status: 'unsent' }))
      else setAnswer((now) => ({ ...now, status: 'failed', error }))
    }
  }
  /** What the request would carry; nothing is sent for this. */
  async function look() {
    try {
      const reply = await window.nova.ai({ ...request(crypto.randomUUID()), dry: true } as AiRequest)
      if (reply.needsSetup) ui.setUpAi()
      else show(reply.preview ? { result: reply.preview } : { error: '模型没有给出内容' })
    } catch (cause) {
      show({ error: errorText(cause) })
    }
  }
  useEffect(() => {
    if (started.current) return
    started.current = true
    void start()
  }, [])

  const { status, phase, text, reply, error } = answer
  const done = status === 'done'
  const written = result ? (live?.(text) ?? '') : text
  useEffect(() => {
    if (status !== 'running') return
    working?.(true)
    return () => working?.(false)
  }, [status])
  // The answer may have come in below what shows: the result half of a conflict is short.
  useEffect(() => {
    if (done) root.current?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() })
  }, [done])
  return (
    <div ref={root} className="ai-slot">
      <section ref={morph} className="ai-panel" aria-label={t(title)}>
        {status === 'running' && <span className="ai-flow" aria-hidden="true" />}
        <div className="ai-head">
          {status === 'running' ? <span className="spinner" aria-hidden="true" /> : <IconSparkle aria-hidden="true" />}
          <strong>
            <T>{title}</T>
          </strong>
          <span role="status">
            {status === 'running' ? t(phases[phase]) : status === 'done' ? '' : t(ended[status])}
          </span>
          {status === 'running' && (
            <button
              type="button"
              className="secondary"
              onClick={single(() => {
                end(true)
                setAnswer((now) => ({ ...now, status: 'stopped' }))
              })}
            >
              <T>停止生成</T>
            </button>
          )}
          {status !== 'running' && status !== 'done' && (
            <button type="button" className="secondary" onClick={single(() => void start())}>
              <T>重试</T>
            </button>
          )}
          <button
            type="button"
            className="ws-tool"
            {...tip(t('查看将发送的内容'))}
            aria-label={t('查看将发送的内容')}
            onClick={single(() => void look())}
          >
            <IconEye />
          </button>
          {done && !result && (
            <CopyButton className="ws-tool" {...tip(t('复制回答'))} aria-label={t('复制回答')} copy={() => ui.copy(text)} />
          )}
          <button
            type="button"
            className="ws-tool"
            {...tip(t('关闭'))}
            aria-label={t('关闭')}
            onClick={() => {
              end(true)
              leave()
            }}
          >
            <IconClose />
          </button>
        </div>
        {error && <small className="ai-error">{error}</small>}
        {result && done && reply
          ? result(reply)
          : !!written && (
              <div className="ai-text selectable">
                {/* Lines of a file are shown as they are: their backticks are code. */}
                {result ? written : inlineCode(written).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
              </div>
            )}
        {done && reply?.answer?.truncated && (
          <small>
            <T>改动较大，只读了部分内容</T>
          </small>
        )}
        {done && (
          <small>
            <T>由 AI 生成，请自行核对</T>
          </small>
        )}
      </section>
      {shown && <AiPreview shown={shown} close={() => show(undefined)} />}
    </div>
  )
}
