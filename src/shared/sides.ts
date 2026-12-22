import type { ConflictSides } from './ipc'

/**
 * What the two sides of a conflict are called, as a source text and its values. Git's "ours" and "theirs" swap their
 * everyday meaning during a rebase, so the app never shows those words: only branch and commit names.
 */
export function sideName(sides: ConflictSides | undefined, side: 'ours' | 'theirs'): { text: string; vars: { name: string } } {
  const name = sides?.[side] ?? ''
  const text = (() => {
    if (sides?.kind === 'stash' && side === 'theirs') return '储藏里的版本'
    if (!name) return side === 'ours' ? '当前版本' : '并入的版本'
    if (sides?.kind === 'rebase') return side === 'ours' ? '{name}（变基目标）' : '{name}（你的提交）'
    if (sides?.kind === 'revert' && side === 'theirs') return '还原 {name} 之后'
    return side === 'ours' ? '{name}（当前）' : '{name}（并入）'
  })()
  return { text, vars: { name } }
}
