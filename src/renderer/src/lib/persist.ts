import { useCallback, useState } from 'react'

const PREFIX = 'nova:'
/** Reads a JSON value saved by `usePersisted`; anything missing, broken or of another type gives the fallback. */
export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (raw === null) return fallback
    const value = JSON.parse(raw)
    return typeof value === typeof fallback && value !== null ? (value as T) : fallback
  } catch {
    return fallback
  }
}
/**
 * Saves a small piece of view state (fold, filter, last fetch). Returns whether it was kept: a caller that must not lose
 * something (a commit draft) says so; for the rest, failure is not worth an error.
 */
export function writeStored(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
    return true
  } catch {
    // Storage may be full or disabled; the value then lasts only for this session.
    return false
  }
}
/** `useState` that remembers its value across restarts, under a key such as `history:<repo>`. */
export function usePersisted<T>(key: string, fallback: T) {
  const [value, set] = useState<T>(() => readStored(key, fallback))
  const update = useCallback(
    (next: T) => {
      set(next)
      writeStored(key, next)
    },
    [key],
  )
  return [value, update] as const
}
