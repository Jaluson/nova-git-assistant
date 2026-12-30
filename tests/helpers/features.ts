// Shared setup of tests/features/: importing it registers the hooks for the importing test file.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { Git } from '../../src/main/git'
import type { Command, Result } from '../../src/shared/ipc'

// Every write also records the refs it moves (refs/nova/undo), a few more Git processes each; slow to start on Windows.
vi.setConfig({ testTimeout: 20_000 })

export let base: string, repo: string, git: Git
export const cli = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
export const run = <C extends Command>(c: C) => git.execute(repo, c) as Promise<Result<C>>

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'nova-feat-'))
  repo = join(base, 'repo')
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n')
  git = new Git('git', new AbortController().signal, () => {})
  execFileSync('git', ['init', repo])
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
})
export async function commitFile(name: string, text: string, message = name) {
  writeFileSync(join(repo, name), text)
  await run({ op: 'stage', files: [name] })
  await run({ op: 'commit', message })
}
