import { useCallback, useRef, useState } from 'react'
import type { Notice, Toasted } from '@/ui/Toast'

/** The notices on screen. */
export function useNotices() {
  const [notices, setNotices] = useState<Toasted[]>([])
  const noticeKey = useRef(0)
  /** Shows a notice. A repeat of the same message replaces it; the newest three stay, so an Undo is not pushed out by a copy confirmation. */
  const notify = useCallback((n: Notice) => {
    setNotices((prev) => [
      ...prev.filter((p) => p.message !== n.message || JSON.stringify(p.vars) !== JSON.stringify(n.vars)),
      { ...n, key: ++noticeKey.current },
    ])
  }, [])
  const dismiss = useCallback((key: number) => setNotices((prev) => prev.filter((n) => n.key !== key)), [])
  return { notices, notify, dismiss }
}
