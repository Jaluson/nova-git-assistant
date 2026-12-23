import { useCallback, useEffect, useState } from 'react'
import type { AskRequest } from '@shared/ipc'
import { api } from '../bridge'

/** Questions the main process asks before a Git write. */
export function useAsk() {
  /** The question from the main process on screen (confirmations before Git writes); the main process sends one at a time. */
  const [ask, setAsk] = useState<AskRequest | null>(null)
  useEffect(() => api.onAsk(setAsk), [])
  // While a question is on screen the page confirms it to the main process, at once and then every second.
  // A page that stops (hung) stops confirming; the main process then asks it in the system dialog, and the
  // reply says the question is no longer open, so the page drops it.
  const openId = ask?.id
  useEffect(() => {
    if (openId === undefined) return
    const beat = () =>
      api.replyAsk(openId).then(
        (open) => {
          if (!open) setAsk((prev) => (prev?.id === openId ? null : prev))
        },
        (err) => api.logError(String(err)),
      )
    void beat()
    const timer = setInterval(() => void beat(), 1000)
    return () => clearInterval(timer)
  }, [openId])
  const answerAsk = useCallback((id: number, ok: boolean, more?: { other?: boolean; remember?: boolean }) => {
    api.replyAsk(id, ok, more).catch((err) => api.logError(String(err)))
    // Only the question that was answered is dropped; a newer one that arrived meanwhile stays.
    setAsk((prev) => (prev?.id === id ? null : prev))
  }, [])
  return { ask, answerAsk }
}
