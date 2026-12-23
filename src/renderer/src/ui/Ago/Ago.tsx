import { useSyncExternalStore } from 'react'
import { relativeTime } from '@/lib/format'
import { T } from '@/lib/i18n'

/** One shared minute clock: only the relative times on screen re-render when it ticks. */
let minute = Math.floor(Date.now() / 60000)
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
function subscribe(fn: () => void) {
  listeners.add(fn)
  timer ??= setInterval(() => {
    minute = Math.floor(Date.now() / 60000)
    listeners.forEach((l) => l())
  }, 15000)
  return () => {
    listeners.delete(fn)
    if (!listeners.size && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }
}
export const useMinute = () => useSyncExternalStore(subscribe, () => minute)

/** "3 分钟前", kept current without re-rendering its parents. */
export function Ago({ date }: { date: string }) {
  useMinute()
  const phrase = relativeTime(date)
  return <T vars={phrase.vars}>{phrase.text}</T>
}
