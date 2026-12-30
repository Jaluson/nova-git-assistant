// Shared setup of tests/git/: importing it registers the hooks for the importing test file.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { Git } from '../../src/main/git'
import type { Command, Result } from '../../src/shared/ipc'

// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })

export let base: string, repo: string, git: Git, controller: AbortController
export const progress = vi.fn()
export const cli = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
export const run = <C extends Command>(c: C, cwd = repo) => git.execute(cwd, c) as Promise<Result<C>>
export const status = (cwd = repo) => run({ op: 'status' }, cwd)
export async function commit(text: string, cwd = repo) {
  writeFileSync(join(cwd, 'file'), text)
  await run({ op: 'stage', files: ['file'] }, cwd)
  await run({ op: 'commit', message: text }, cwd)
}

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'nova-git-'))
  repo = join(base, 'work space')
  mkdirSync(repo)
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(
    join(base, 'config'),
    '[init]\n defaultBranch = main\n[user]\n name = Tester\n email = tester@example.invalid\n',
  )
  controller = new AbortController()
  progress.mockClear()
  git = new Git('git', controller.signal, progress)
  await git.init(repo)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})
