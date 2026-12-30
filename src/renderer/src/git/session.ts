import { useSyncExternalStore } from 'react'
import type { Vars } from '@shared/i18n'
import { dateText } from '@/lib/format'

/**
 * Operation log and live progress, kept outside React state so a stream of Git progress lines
 * re-renders only the components that show them, not the whole window.
 */
/** `text` is a Chinese template when `vars` is given (shown with `T`); otherwise it is shown as it is, such as Git's output. */
export type LogEntry = { time: string; text: string; level: 'info' | 'error'; vars?: Vars }
type Progress = { text: string; percent: number }

let logs: LogEntry[] = []
const idle: Progress = { text: '', percent: -1 }
/** Live progress per repository id ('' for tasks such as clone that belong to none). */
let progress = new Map<string, Progress>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** Percentage lines ("Receiving objects: 45%") are progress, not history: only the final one is worth keeping. */
export const isProgressLine = (line: string) => /\d{1,3}%/.test(line) && !/done\.?$/i.test(line.trim())

export function addLog(text: string, level: LogEntry['level'] = 'info', vars?: Vars) {
  const entry: LogEntry = { time: dateText(new Date(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }), text: text.slice(0, 6000), level, vars }
  logs = [entry, ...logs.slice(0, 199)]
  emit()
}
/**
 * Shows a progress line for one repository and, unless it is only a percentage tick, records it.
 * `label` (the repository name) prefixes the log entry when the line comes from a repository in the background.
 */
export function reportProgress(line: string, key = '', label = '') {
  if (!isProgressLine(line) && line) addLog(label ? `${label} · ${line}` : line)
  const before = progress.get(key) ?? idle
  const percent = /(\d{1,3})%/.exec(line)?.[1]
  setProgress(key, { text: line, percent: percent ? Math.min(100, Number(percent)) : before.percent })
}
export function clearProgress(key = '') {
  setProgress(key, idle)
}
function setProgress(key: string, next: Progress) {
  const before = progress.get(key) ?? idle
  if (next.text === before.text && next.percent === before.percent) return
  progress = new Map(progress)
  if (next === idle) progress.delete(key)
  else progress.set(key, next)
  emit()
}
export const useLogs = () => useSyncExternalStore(subscribe, () => logs)
export const useProgress = (key = '') => useSyncExternalStore(subscribe, () => progress.get(key) ?? idle)

/** The message of an IPC error without Electron's "Error invoking remote method" wrapper. */
export function errorText(e: unknown) {
  return String(e)
    .replace(/^.*?Error invoking remote method '[^']+': /, '')
    .replace(/^Error: /, '')
}
