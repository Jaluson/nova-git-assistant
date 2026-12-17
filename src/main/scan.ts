import { lstat, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

/** Folders never searched for repositories: dependencies, caches and system folders. */
const skipped = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'venv',
  '__pycache__',
  'target',
  '$recycle.bin',
  'system volume information',
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata',
])

export type Found = { path: string; name: string }
export type ScanOptions = {
  /** Folder levels below the root to look into; the root itself is level 0. */
  depth?: number
  /** Stop after this many repositories. */
  limit?: number
  /** Stop after reading this many folders, so a whole drive cannot keep the scan busy. */
  budget?: number
  signal?: AbortSignal
}

/**
 * Finds repository roots below `root`: folders holding a `.git` folder or file (a worktree or
 * submodule has a file). It does not look inside a repository it found, so nested repositories
 * and submodules are left out; it never follows symbolic links or junctions, skips hidden
 * folders and dependency folders, and reads folders breadth first so shallow repositories come first.
 */
export async function scanRepos(root: string, options: ScanOptions = {}) {
  const { depth = 4, limit = 500, budget = 20000, signal } = options
  const found: Found[] = []
  let queue: string[] = [root]
  let read = 0
  let partial = false
  for (let level = 0; level <= depth && queue.length && !partial; level++) {
    const next: string[] = []
    for (const dir of queue) {
      signal?.throwIfAborted()
      if (read++ >= budget) {
        partial = true
        break
      }
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      if (entries.some((e) => e.name === '.git' && (e.isDirectory() || e.isFile()))) {
        found.push({ path: dir, name: basename(dir) || dir })
        if (found.length >= limit) {
          partial = true
          break
        }
        continue
      }
      if (level === depth) continue
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || skipped.has(e.name.toLowerCase())) continue
        const child = join(dir, e.name)
        // Dirent already says "not a link"; lstat again because Windows junctions can report as folders.
        const info = await lstat(child).catch(() => undefined)
        if (info?.isDirectory() && !info.isSymbolicLink()) next.push(child)
      }
    }
    queue = next.sort((a, b) => a.localeCompare(b))
  }
  return { found: found.sort((a, b) => a.path.localeCompare(b.path)), partial }
}
