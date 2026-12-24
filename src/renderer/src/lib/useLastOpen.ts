import { useRef } from 'react'

/** The width a pane that folds away last had while open (`fallback` when it starts folded); 0 is folded. */
export function useLastOpen(width: number, fallback: number) {
  const last = useRef(width || fallback)
  if (width) last.current = width
  return last.current
}
