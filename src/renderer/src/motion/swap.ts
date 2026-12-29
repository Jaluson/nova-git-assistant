import { useLayoutEffect, useRef, useState } from 'react'
import { arriveParts, leaveParts } from './enter'
import { reducedMotion } from './timing'

/**
 * A change of tab inside a view, made the way views change (enter.ts): the pieces on screen fade out, then those that
 * take their place come in one after another. `key` is what was asked for; returns what to draw meanwhile. `pieces`
 * finds the elements that the change replaces, asked before it and after.
 */
export function useSwap<K>(key: K, pieces: () => ArrayLike<Element> | undefined): K {
  const [shown, setShown] = useState(key)
  const find = useRef(pieces)
  find.current = pieces
  const leaving = useRef<Animation[]>([])
  const last = useRef(shown)

  useLayoutEffect(() => {
    // Swapped, or back to what is still on screen: what had begun to leave is whole again.
    if (key === shown) {
      leaving.current.forEach((a) => a.cancel())
      leaving.current = []
      return
    }
    const parts = Array.from(find.current() ?? [])
    // Nothing to watch leave: less motion was asked for, or none of it is in sight.
    if (reducedMotion() || document.hidden || !parts.some((el) => el.checkVisibility())) return setShown(key)
    if (!leaving.current.length) leaving.current = leaveParts(parts)
    let dropped = false
    leaving.current[0]!.finished.then(
      () => dropped || setShown(key),
      () => {},
    )
    return () => {
      dropped = true
    }
  }, [key, shown])

  useLayoutEffect(() => {
    if (last.current === shown) return
    last.current = shown
    if (!reducedMotion()) arriveParts(Array.from(find.current() ?? []))
  }, [shown])

  return shown
}
