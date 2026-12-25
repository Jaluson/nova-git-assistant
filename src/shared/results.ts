// Texts a Git write returns that the page also has to recognise.

/** What `rewrite` returns when its rebase stopped at a conflict: the history is not rewritten yet. */
export const REWRITE_STOPPED = '整理时遇到冲突，已停在变基中途。请解决冲突后继续，或中止变基回到整理前。'

/** The line added to a write's result when the write could not be recorded in the operation log. */
export const unlogged = (note: string) => `未能写入操作记录：${note}`
export const isUnlogged = (line: string) => line.startsWith(unlogged(''))
