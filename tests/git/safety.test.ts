import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { redact } from '../../src/main/git'
import { base, repo, git, controller, cli, run, status, commit } from '../helpers/git'

test('rejects unsafe options, paths and helpers, protects untracked files and cancels', async () => {
  await expect(run({ op: 'switch', name: '--discard-changes' })).rejects.toThrow()
  await expect(run({ op: 'diff', path: '../config', side: 'work' })).rejects.toThrow()
  await expect(run({ op: 'addRemote', name: 'origin', url: 'ext::tool' })).rejects.toThrow()
  expect(redact('https://user:pass@host/path?token=hidden')).toBe('https://***@host/path?token=***')
  writeFileSync(join(repo, 'file'), 'keep')
  await expect(run({ op: 'discard', files: ['file'] })).rejects.toThrow()
  expect(readFileSync(join(repo, 'file'), 'utf8')).toBe('keep')
  const pending = status()
  controller.abort()
  await expect(pending).rejects.toThrow(/取消/)
  await expect(status()).rejects.toThrow()
})

test('a failed switch does not pop an older stash when there was nothing to stash', async () => {
  const lib = join(base, 'lib')
  mkdirSync(lib)
  cli(lib, 'init', '-q')
  writeFileSync(join(lib, 'x'), '1')
  cli(lib, 'add', 'x')
  cli(lib, 'commit', '-qm', 'lib')
  await commit('one')
  cli(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib')
  cli(repo, 'commit', '-qm', 'submodule')
  cli(repo, 'worktree', 'add', '-q', join(base, 'other'), '-b', 'held')
  writeFileSync(join(repo, 'file'), 'kept aside')
  cli(repo, 'stash', 'push', '-q')
  // A change inside the submodule only: the status lists it, but stash has nothing to take.
  writeFileSync(join(repo, 'lib', 'x'), '2')
  await expect(run({ op: 'switch', name: 'held', stash: true })).rejects.toThrow()
  expect(cli(repo, 'stash', 'list')).toContain('stash@{0}')
  expect(readFileSync(join(repo, 'file'), 'utf8')).toBe('one')
})

test('the contents of secret files are not sent to an AI provider', async () => {
  const secret = ['.env', '.npmrc', 'credentials', 'conf/secrets.yaml', 'conf/key.p8', 'infra/prod.tfvars']
  mkdirSync(join(repo, 'conf'))
  mkdirSync(join(repo, 'infra'))
  for (const file of secret) writeFileSync(join(repo, file), 'hidden-value\n')
  writeFileSync(join(repo, 'secrets.ts'), 'visible-value\n')
  cli(repo, 'add', '-A')
  const { diff, files } = await git.staged(repo, false)
  expect(diff).not.toContain('hidden-value')
  expect(diff).toContain('visible-value')
  // The names still go: the message may have to say that such a file changed.
  for (const file of secret) expect(files).toContain(file)
})
