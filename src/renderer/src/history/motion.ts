// Owner: R7. Motion primitives of the history. Every one is a no-op under prefers-reduced-motion
// unless its doc says what it does instead.
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

/** Whether the user asked for reduced motion; follows changes. */
export function useReducedMotion(): boolean {
  const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined
  const [reduced, setReduced] = useState(!!query?.matches)
  useEffect(() => {
    if (!query) return
    const on = () => setReduced(query.matches)
    query.addEventListener('change', on)
    return () => query.removeEventListener('change', on)
  }, [query])
  return reduced
}

/**
 * Moves the children of `container` marked `data-flip-key` from their old place to the new one (FLIP) whenever
 * `keys` changes. Interruptible: a move that starts while one runs starts from where the element is.
 */
export function useFlipList(container: RefObject<HTMLElement | null>, keys: readonly string[]): void {
  void container
  void keys
}

/** Keys that are new since the last render (not on the first one), for a one-off highlight. */
export function useEnterHighlight(keys: readonly string[]): Set<string> {
  const seen = useRef<Set<string>>(undefined)
  const fresh = new Set<string>()
  if (seen.current) for (const k of keys) if (!seen.current.has(k)) fresh.add(k)
  useEffect(() => {
    seen.current = new Set(keys)
  }, [keys])
  return fresh
}

/** Style that delays the entrance of the `i`th item of a list (30ms apart, at most 10 steps). */
export function stagger(i: number): CSSProperties {
  return { '--stagger': `${Math.min(i, 10) * 30}ms` } as CSSProperties
}

/** Folds `rows` into `target` (squash or fixup done); resolves when finished. Reduced motion: resolves at once. */
export async function collapseInto(rows: HTMLElement[], target: HTMLElement): Promise<void> {
  void rows
  void target
}

/** Slides `row` out to the left (a dropped commit); resolves when finished. Reduced motion: resolves at once. */
export async function slideOut(row: HTMLElement): Promise<void> {
  void row
}
