import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { vi } from 'vitest'
import { Git } from '../src/main/git'
import type { Command, Result } from '../src/shared/ipc'

/** A repository in the system's temporary folder with its own Git configuration, for tests with a real Git. */
export function tempRepo(prefix: string) {
  const base = mkdtempSync(join(tmpdir(), prefix))
  for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) vi.stubEnv(key, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(base, 'config'))
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base)
  writeFileSync(join(base, 'config'), '[init]\n defaultBranch = main\n[user]\n name = T\n email = t@example.invalid\n[core]\n autocrlf = false\n')
  const repo = join(base, 'repo')
  mkdirSync(repo)
  const git = new Git('git', new AbortController().signal, () => {})
  const cli = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
  /** Runs a command that is expected to stop at a conflict. */
  const fails = (...args: string[]) => {
    try {
      cli(...args)
    } catch {
      return
    }
    throw new Error(`git ${args.join(' ')} was expected to fail`)
  }
  const put = (path: string, data: string | Buffer) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), data)
  }
  cli('init', '-q')
  return {
    base,
    repo,
    git,
    cli,
    fails,
    put,
    get: (path: string) => readFileSync(join(repo, path)),
    commit(message: string, files: Record<string, string | Buffer> = {}) {
      for (const [path, data] of Object.entries(files)) put(path, data)
      cli('add', '-A')
      cli('commit', '-qm', message)
      return cli('rev-parse', 'HEAD')
    },
    run: <C extends Command>(c: C) => git.execute(repo, c) as Promise<Result<C>>,
    done() {
      vi.unstubAllEnvs()
      rmSync(base, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}
