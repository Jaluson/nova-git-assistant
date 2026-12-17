import { useSyncExternalStore } from 'react'

/**
 * Operation log and live progress, kept outside React state so a stream of Git progress lines
 * re-renders only the components that show them, not the whole window.
 */
export type LogEntry = { time: string; text: string; level: 'info' | 'error' }
type Progress = { text: string; percent: number }

let logs: LogEntry[] = []
let progress: Progress = { text: '', percent: -1 }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** Percentage lines ("Receiving objects: 45%") are progress, not history: only the final one is worth keeping. */
export const isProgressLine = (line: string) => /\d{1,3}%/.test(line) && !/done\.?$/i.test(line.trim())

export function addLog(text: string, level: LogEntry['level'] = 'info') {
  const entry = { time: new Date().toLocaleTimeString(), text: text.slice(0, 6000), level }
  logs = [entry, ...logs.slice(0, 199)]
  emit()
}
/** Shows a progress line and, unless it is only a percentage tick, records it. */
export function reportProgress(line: string) {
  if (!isProgressLine(line) && line) addLog(line)
  const percent = /(\d{1,3})%/.exec(line)?.[1]
  setProgress({ text: line, percent: percent ? Math.min(100, Number(percent)) : progress.percent })
}
export function clearProgress() {
  setProgress({ text: '', percent: -1 })
}
function setProgress(next: Progress) {
  if (next.text === progress.text && next.percent === progress.percent) return
  progress = next
  emit()
}
export const useLogs = () => useSyncExternalStore(subscribe, () => logs)
export const useProgress = () => useSyncExternalStore(subscribe, () => progress)

/** The message of an IPC error without Electron's "Error invoking remote method" wrapper. */
export function errorText(e: unknown) {
  return String(e)
    .replace(/^.*?Error invoking remote method '[^']+': /, '')
    .replace(/^Error: /, '')
}
