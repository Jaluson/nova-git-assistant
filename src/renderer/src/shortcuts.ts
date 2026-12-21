import { useEffect, useRef } from 'react'

/** Single source for every keyboard shortcut: the panel, button titles and the handler read it. */
export const shortcuts = {
  refresh: { keys: ['F5', 'Ctrl+R'], label: '刷新仓库状态' },
  changes: { keys: ['Ctrl+1'], label: '切换到工作区' },
  history: { keys: ['Ctrl+2'], label: '切换到历史' },
  stageAll: { keys: ['Ctrl+Shift+A'], label: '暂存全部未暂存文件' },
  commit: { keys: ['Ctrl+Enter'], label: '提交（在提交信息中）' },
  stash: { keys: ['Ctrl+Shift+S'], label: '储藏全部更改' },
  newBranch: { keys: ['Ctrl+Shift+N'], label: '新建分支' },
  sidebar: { keys: ['Ctrl+B'], label: '显示或隐藏侧栏' },
  open: { keys: ['Ctrl+O'], label: '打开本地仓库' },
  overview: { keys: ['Ctrl+Shift+O'], label: '仓库总览：所有仓库的状态和批量操作' },
  palette: { keys: ['Ctrl+K'], label: '命令面板：搜索命令、分支、标签、仓库' },
  settings: { keys: ['Ctrl+,'], label: '打开设置' },
  help: { keys: ['Ctrl+/'], label: '查看快捷键' },
  nextFile: { keys: [']'], label: '下一个文件' },
  prevFile: { keys: ['['], label: '上一个文件' },
  nextHunk: { keys: ['N'], label: '下一个差异块' },
  prevHunk: { keys: ['P'], label: '上一个差异块' },
} as const
export type ShortcutId = keyof typeof shortcuts

export const keyLabel = (id: ShortcutId) => shortcuts[id].keys.join(' / ')

/** True when a keydown matches a combo such as "Ctrl+Shift+A" or "F5". */
export function matches(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>, combo: string) {
  const parts = combo.split('+')
  const key = parts.pop()!
  const ctrl = parts.includes('Ctrl')
  const shift = parts.includes('Shift')
  if ((e.ctrlKey || e.metaKey) !== ctrl || e.shiftKey !== shift || e.altKey) return false
  if (/^[A-Z]$/.test(key)) return e.code === 'Key' + key
  if (/^\d$/.test(key)) return e.code === 'Digit' + key
  if (key === '/') return e.code === 'Slash'
  if (key === ',') return e.code === 'Comma'
  if (key === '[') return e.code === 'BracketLeft'
  if (key === ']') return e.code === 'BracketRight'
  return e.key === key
}

/** True while focus is somewhere that takes typed text, where single-key shortcuts must not fire. */
function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, select'))
}

/**
 * Global shortcuts. Ignored while a modal dialog is open or an IME is composing;
 * Ctrl+Enter is left to the commit form, and keys without a modifier are ignored while typing.
 */
export function useShortcuts(handlers: Partial<Record<ShortcutId, () => void>>) {
  const ref = useRef(handlers)
  ref.current = handlers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return
      for (const [id, { keys }] of Object.entries(shortcuts) as [ShortcutId, (typeof shortcuts)[ShortcutId]][]) {
        if (id === 'commit') continue
        const run = ref.current[id]
        if (run && keys.some((k) => matches(e, k) && (k.includes('Ctrl') || /^F\d/.test(k) || !typing(e.target)))) {
          e.preventDefault()
          run()
          return
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
