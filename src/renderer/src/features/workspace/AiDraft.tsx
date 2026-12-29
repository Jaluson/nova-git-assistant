import { useState } from 'react'
import { IconSparkle } from '@/icons'
import { useMorph } from '@/motion/morph'
import { useTx } from '@/lib/i18n'
import type { CommitDraftState } from './useCommitDraft'

export type AcceptedDraft = { job: string; previous: string; text: string }

export function AiDraft({
  draft,
  currentText,
  accepted,
  stale,
  onAdopt,
  onIgnore,
  onUndo,
  onCopy,
  onRegenerate,
}: {
  draft: CommitDraftState
  currentText: string
  accepted?: AcceptedDraft
  /** What is to be committed is no longer what the draft was written from. */
  stale?: boolean
  onAdopt: () => void
  onIgnore: () => void
  onUndo: () => void
  onCopy: () => Promise<boolean>
  onRegenerate: () => void
}) {
  const morph = useMorph()
  const t = useTx()
  const [copied, setCopied] = useState<string>()
  if (draft.status === 'idle') return null
  const running = draft.status === 'reading' || draft.status === 'waiting' || draft.status === 'writing'
  const text = draft.text
  const adopted = draft.status === 'review' && accepted?.job === draft.job
  const canUndo = adopted && currentText === accepted.text
  const seconds = draft.elapsedSeconds
  const stage = running
    ? draft.status === 'reading'
      ? '正在读取改动'
      : draft.status === 'waiting'
        ? '正在等待 AI'
        : '正在生成说明'
    : draft.status === 'review'
      ? '生成完成'
      : draft.status === 'stopped'
        ? '生成已停止'
        : '生成失败'

  return (
    <section ref={morph} className="ws-ai-note" data-active={running || undefined} data-error={draft.status === 'failed' || undefined}>
      {running && <span className="ai-flow" aria-hidden="true" />}
      <div className="ws-ai-stage-row">
        <span className="ai-mark">
          <IconSparkle aria-hidden="true" />
          <span role="status">{t(stage)}</span>
        </span>
        {!running && seconds > 1 && <small>{t('已用 {seconds} 秒', { seconds: seconds.toFixed(1) })}</small>}
      </div>
      {running && draft.sent && <small>{t('{provider} · {files} 个文件', { provider: draft.sent.provider, files: draft.sent.files })}</small>}
      {draft.status === 'failed' && draft.error && <small className="ws-ai-error">{draft.error}</small>}
      {(draft.status === 'stopped' || draft.status === 'failed') && <strong className="ws-ai-incomplete">{t('未完成')}</strong>}
      {text && !adopted && <pre className="ws-ai-text selectable">{text}</pre>}
      {draft.status === 'review' && draft.truncated && <small>{t('改动较大，说明只根据部分内容生成，请检查')}</small>}
      {draft.status === 'review' && stale && <small className="ws-ai-error">{t('暂存的内容在生成后变了，请核对说明或重新生成')}</small>}
      {!running && (
      <div className="ws-ai-actions">
        {draft.status === 'review' && !adopted && (
          <>
            <button type="button" className="secondary" onClick={onAdopt}>{t('采用')}</button>
            <button type="button" className="secondary" onClick={onIgnore}>{t('忽略')}</button>
          </>
        )}
        {canUndo && <button type="button" className="secondary" onClick={onUndo}>{t('撤销')}</button>}
        {(draft.status === 'stopped' || draft.status === 'failed') && text && (
          <button type="button" className="secondary" onClick={() => void onCopy().then((ok) => ok && setCopied(draft.job))}>
            {copied === draft.job ? t('已复制') : t('复制草稿')}
          </button>
        )}
        {draft.status === 'stopped' && <button type="button" className="secondary" onClick={onRegenerate}>{t('重新生成')}</button>}
        {draft.status === 'failed' && <button type="button" className="secondary" onClick={onRegenerate}>{t('重试')}</button>}
        {(draft.status === 'stopped' || draft.status === 'failed') && <button type="button" className="secondary" onClick={onIgnore}>{t('忽略')}</button>}
      </div>
      )}
      {adopted && <small>{t('说明由 AI 生成，请检查后再提交')}</small>}
    </section>
  )
}
