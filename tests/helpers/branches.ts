// Shared setup of tests/branches/: importing it registers the hooks for the importing test file.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { Git } from '../../src/main/git'
import type { Command, Result } from '../../src/shared/ipc'

// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })

export let base: string, repo: string, hub: string, other: string, git: Git
export const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
export const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
export function commit(cwd: string, name: string, text: string) {
  writeFileSync(join(cwd, name), text)
  cli(cwd, 'add', '--', name)
  cli(cwd, 'commit', '-qm', `${name} ${text}`)
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'nova-branches-'))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  hub = join(base, 'hub.git')
  repo = join(base, 'repo')
  other = join(base, 'other')
  cli(base, 'init', '-q', '--bare', hub)
  mkdirSync(repo)
  cli(repo, 'init', '-q')
  commit(repo, 'a.txt', 'one')
  cli(repo, 'remote', 'add', 'origin', hub)
  cli(repo, 'push', '-q', '-u', 'origin', 'main')
  cli(base, 'clone', '-q', hub, 'other')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})

/**
 * Switches to `topic` with a local edit and an untracked file stashed first, and cancels while a filter of slow.txt keeps
 * Git busy: `clean` runs as the edit is stashed, `smudge` as topic's version is written. Returns how the switch ended.
 */
export async function cancelledSwitch(during: 'clean' | 'smudge', seconds: number) {
  writeFileSync(join(repo, '.gitattributes'), 'slow.txt filter=slow\n')
  cli(repo, 'add', '.gitattributes')
  commit(repo, 'slow.txt', 'main')
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'slow.txt', 'topic version')
  cli(repo, 'switch', '-q', 'main')
  // Stashing an edit of slow.txt writes main's version back, which smudges too: that case edits another file.
  writeFileSync(join(repo, during === 'clean' ? 'slow.txt' : 'a.txt'), 'local edit')
  writeFileSync(join(repo, 'new.txt'), 'untracked')
  const busy = join(base, 'busy')
  // Only the first run waits: what comes after the cancel is as quick as ever.
  const mark = busy.replace(/\\/g, '/')
  cli(repo, 'config', `filter.slow.${during}`, `if [ ! -e "${mark}" ]; then echo x > "${mark}"; sleep ${seconds}; fi; cat`)
  const controller = new AbortController()
  const ended = new Git('git', controller.signal, () => {})
    .execute(repo, { op: 'switch', name: 'topic', stash: true })
    .then(() => 'switched', (e: Error) => e.message)
  await vi.waitUntil(() => existsSync(busy), { timeout: 15_000, interval: 20 })
  controller.abort()
  return ended
}
