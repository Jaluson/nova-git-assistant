import { useEffect, useRef } from 'react'
import type { Prefs } from '@shared/ipc'
import type { Notice } from '@/ui/Toast'

/** Changes the interface font size with Ctrl + wheel (see window.ts). */
export function useZoom(prefs: Prefs | undefined, save: (prefs: Partial<Prefs>) => void, notify: (n: Notice) => void) {
  // Ctrl + wheel changes the interface font size one step at a time.
  const fontRef = useRef(13)
  fontRef.current = prefs?.font ?? 13
  useEffect(() => {
    const onZoom = (e: Event) => {
      const next = Math.max(12, Math.min(18, fontRef.current + (e as CustomEvent<number>).detail))
      if (next === fontRef.current) return
      fontRef.current = next
      document.documentElement.style.fontSize = next + 'px'
      save({ font: next })
      notify({ message: '界面字号 {px}px', vars: { px: next } })
    }
    window.addEventListener('nova:zoom', onZoom)
    return () => window.removeEventListener('nova:zoom', onZoom)
  }, [])
}
