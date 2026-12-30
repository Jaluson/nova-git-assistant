import { useEffect, useRef } from 'react'

/** The sections of the shortcut panel, in its order. */
export const shortcutGroups = { general: '通用', views: '视图与工作空间', changes: '提交与差异', history: '提交历史' } as const
export type ShortcutGroup = keyof typeof shortcutGroups

/** Single source for every keyboard shortcut: the panel, button titles and the handler read it. */
export const shortcuts = {
  refresh: { keys: ['F5', 'Ctrl+R'], label: '刷新仓库状态', group: 'general' },
  changes: { keys: ['Ctrl+1'], label: '切换到工作区', group: 'views' },
  history: { keys: ['Ctrl+2'], label: '切换到历史', group: 'views' },
  insights: { keys: ['Ctrl+3'], label: '切换到概况', group: 'views' },
  stageAll: { keys: ['Ctrl+Shift+A'], label: '暂存全部未暂存文件（筛选时仅限匹配项）', group: 'changes' },
  commit: { keys: ['Ctrl+Enter'], label: '提交（在提交信息中）', group: 'changes' },
  stash: { keys: ['Ctrl+Shift+S'], label: '储藏全部更改', group: 'changes' },
  newBranch: { keys: ['Ctrl+Shift+N'], label: '新建分支', group: 'changes' },
  sidebar: { keys: ['Ctrl+B'], label: '显示或隐藏侧栏', group: 'general' },
  nextTab: { keys: ['Ctrl+Tab'], label: '下一个工作空间', group: 'views' },
  prevTab: { keys: ['Ctrl+Shift+Tab'], label: '上一个工作空间', group: 'views' },
  closeTab: { keys: ['Ctrl+W'], label: '关闭当前工作空间的标签', group: 'views' },
  open: { keys: ['Ctrl+O'], label: '打开本地仓库', group: 'general' },
  overview: { keys: ['Ctrl+Shift+O'], label: '工作空间总览：所有仓库的状态和批量操作', group: 'general' },
  palette: { keys: ['Ctrl+K'], label: '命令面板：搜索命令、分支、标签、仓库', group: 'general' },
  settings: { keys: ['Ctrl+,'], label: '打开设置', group: 'general' },
  help: { keys: ['Ctrl+/'], label: '查看快捷键', group: 'general' },
  nextFile: { keys: [']'], label: '下一个文件', group: 'changes' },
  prevFile: { keys: ['['], label: '上一个文件', group: 'changes' },
  nextHunk: { keys: ['N'], label: '下一个差异块', group: 'changes' },
  prevHunk: { keys: ['P'], label: '上一个差异块', group: 'changes' },
  // Keys of the history list: they act only while focus is inside the history (see history/keys.ts).
  historyNext: { keys: ['J', 'ArrowDown'], label: '下一个提交', group: 'history' },
  historyPrev: { keys: ['K', 'ArrowUp'], label: '上一个提交', group: 'history' },
  historyToggle: { keys: ['X'], label: '勾选或取消勾选提交', group: 'history' },
  historyClear: { keys: ['Escape'], label: '清空选择或关闭面板', group: 'history' },
  historyOpen: { keys: ['Enter'], label: '打开提交详情', group: 'history' },
  historyPeek: { keys: ['Space'], label: '快速预览改动', group: 'history' },
  historySearch: { keys: ['/'], label: '搜索提交', group: 'history' },
  historyPick: { keys: ['C'], label: 'Cherry-pick 到当前分支', group: 'history' },
  historyReword: { keys: ['R'], label: '修改提交说明', group: 'history' },
  historyFixup: { keys: ['F'], label: '并入到另一个提交', group: 'history' },
  historyDrop: { keys: ['D'], label: '删除提交', group: 'history' },
  historyRebase: { keys: ['I'], label: '从此处交互式变基', group: 'history' },
  historyBlame: { keys: ['B'], label: '查看当前文件的逐行追溯', group: 'history' },
  historyFile: { keys: ['H'], label: '查看当前文件的历史', group: 'history' },
  historyUndo: { keys: ['Ctrl+Z'], label: '撤销上一次操作', group: 'history' },
  historyHead: { keys: ['G'], label: '回到 HEAD', group: 'history' },
} as const satisfies Record<string, { keys: readonly string[]; label: string; group: ShortcutGroup }>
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

/** A dialog holds the keyboard until it begins to leave. */
export const modalOpen = () => !!document.querySelector('dialog[open]:not([data-leaving])')

/**
 * Global shortcuts. Ignored while a modal dialog is open or an IME is composing;
 * Ctrl+Enter is left to the commit form, and keys without a modifier are ignored while typing.
 */
export function useShortcuts(handlers: Partial<Record<ShortcutId, () => void>>) {
  const ref = useRef(handlers)
  ref.current = handlers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || modalOpen()) return
      for (const [id, { keys }] of Object.entries(shortcuts) as [ShortcutId, (typeof shortcuts)[ShortcutId]][]) {
        if (id === 'commit' || shortcuts[id].group === 'history') continue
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
