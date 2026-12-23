import { useEffect, useRef } from 'react'

/** Single source for every keyboard shortcut: the panel, button titles and the handler read it. */
export const shortcuts = {
  refresh: { keys: ['F5', 'Ctrl+R'], label: '刷新仓库状态' },
  changes: { keys: ['Ctrl+1'], label: '切换到工作区' },
  history: { keys: ['Ctrl+2'], label: '切换到历史' },
  insights: { keys: ['Ctrl+3'], label: '切换到概况' },
  stageAll: { keys: ['Ctrl+Shift+A'], label: '暂存全部未暂存文件' },
  commit: { keys: ['Ctrl+Enter'], label: '提交（在提交信息中）' },
  stash: { keys: ['Ctrl+Shift+S'], label: '储藏全部更改' },
  newBranch: { keys: ['Ctrl+Shift+N'], label: '新建分支' },
  sidebar: { keys: ['Ctrl+B'], label: '显示或隐藏侧栏' },
  nextTab: { keys: ['Ctrl+Tab'], label: '下一个标签' },
  prevTab: { keys: ['Ctrl+Shift+Tab'], label: '上一个标签' },
  closeTab: { keys: ['Ctrl+W'], label: '关闭标签' },
  reopenTab: { keys: ['Ctrl+Shift+T'], label: '重新打开关闭的标签' },
  open: { keys: ['Ctrl+O'], label: '打开本地仓库' },
  overview: { keys: ['Ctrl+Shift+O'], label: '仓库总览：所有仓库的状态和批量操作' },
  palette: { keys: ['Ctrl+K'], label: '命令面板：搜索命令、分支、标签、仓库' },
  settings: { keys: ['Ctrl+,'], label: '打开设置' },
  help: { keys: ['Ctrl+/'], label: '查看快捷键' },
  nextFile: { keys: [']'], label: '下一个文件' },
  prevFile: { keys: ['['], label: '上一个文件' },
  nextHunk: { keys: ['N'], label: '下一个差异块' },
  prevHunk: { keys: ['P'], label: '上一个差异块' },
  // Keys of the history list: they act only while focus is inside the history (see history/keys.ts).
  historyNext: { keys: ['J', 'ArrowDown'], label: '下一个提交', scope: 'history' },
  historyPrev: { keys: ['K', 'ArrowUp'], label: '上一个提交', scope: 'history' },
  historyToggle: { keys: ['X'], label: '勾选或取消勾选提交', scope: 'history' },
  historyClear: { keys: ['Escape'], label: '清空选择或关闭面板', scope: 'history' },
  historyOpen: { keys: ['Enter'], label: '打开提交详情', scope: 'history' },
  historyPeek: { keys: ['Space'], label: '快速预览改动', scope: 'history' },
  historySearch: { keys: ['/'], label: '搜索提交', scope: 'history' },
  historyPick: { keys: ['C'], label: 'Cherry-pick 到当前分支', scope: 'history' },
  historyReword: { keys: ['R'], label: '修改提交说明', scope: 'history' },
  historyFixup: { keys: ['F'], label: '并入到另一个提交', scope: 'history' },
  historyDrop: { keys: ['D'], label: '删除提交', scope: 'history' },
  historyRebase: { keys: ['I'], label: '从此处交互式变基', scope: 'history' },
  historyBlame: { keys: ['B'], label: '查看当前文件的逐行追溯', scope: 'history' },
  historyFile: { keys: ['H'], label: '查看当前文件的历史', scope: 'history' },
  historyUndo: { keys: ['Ctrl+Z'], label: '撤销上一次操作', scope: 'history' },
  historyHead: { keys: ['G'], label: '回到 HEAD', scope: 'history' },
} as const satisfies Record<string, { keys: readonly string[]; label: string; scope?: 'history' }>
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
  if (key === 'Space') return e.code === 'Space'
  return e.key === key
}

/** True while focus is somewhere that takes typed text, where single-key shortcuts must not fire. */
function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, .select-list'))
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
        if (id === 'commit' || 'scope' in shortcuts[id]) continue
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
