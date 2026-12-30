import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { command } from '../../src/shared/ipc'
import { repo, cli, run, commit } from '../helpers/menu-ops'

test('the new commands parse, and refuse what has no value', () => {
  expect(command.safeParse({ op: 'resetTo', hash: 'a'.repeat(40), mode: 'soft' }).success).toBe(true)
  expect(command.safeParse({ op: 'resetTo', hash: 'a'.repeat(40), mode: 'keep' }).success).toBe(false)
  expect(command.safeParse({ op: 'checkout', hash: 'main' }).success).toBe(false)
  expect(command.safeParse({ op: 'revert', hash: 'a'.repeat(40), mainline: 0 }).success).toBe(false)
  expect(command.safeParse({ op: 'worktreeLock', path: 'C:/x', reason: 'a\0b' }).success).toBe(true)
})

test('checkout detaches HEAD at a commit and refuses an unknown one', async () => {
  const first = cli(repo, 'rev-parse', 'HEAD')
  commit(repo, 'b.txt', 'two')
  await run({ op: 'checkout', hash: first })
  expect(cli(repo, 'rev-parse', 'HEAD')).toBe(first)
  expect(cli(repo, 'branch', '--show-current')).toBe('')
  await expect(run({ op: 'checkout', hash: 'f'.repeat(40) })).rejects.toThrow()
  // A tree is not a commit.
  await expect(run({ op: 'checkout', hash: cli(repo, 'rev-parse', 'HEAD^{tree}') })).rejects.toThrow('找不到该提交')
})

test('rebase replays the current branch onto a branch or a commit, and refuses a dirty tree or itself', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'topic.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'main.txt', 'main')
  cli(repo, 'switch', '-q', 'topic')
  await expect(run({ op: 'rebase', onto: 'topic' })).rejects.toThrow('不能变基到自己')
  writeFileSync(join(repo, 'a.txt'), 'dirty')
  await expect(run({ op: 'rebase', onto: 'main' })).rejects.toThrow('变基前请先提交或储藏')
  cli(repo, 'checkout', '--', 'a.txt')
  await run({ op: 'rebase', onto: 'main' })
  expect(cli(repo, 'log', '--format=%s', '-3').split('\n')).toEqual(['topic.txt topic', 'main.txt main', 'a.txt one'])
  // Onto a full commit hash.
  const base1 = cli(repo, 'rev-parse', 'HEAD~2')
  await run({ op: 'rebase', onto: base1 })
  expect(cli(repo, 'rev-parse', 'HEAD~2')).toBe(base1)
})

test('rebase also replays commits a remote already has', async () => {
  commit(repo, 'm.txt', 'main')
  cli(repo, 'push', '-q')
  cli(repo, 'switch', '-qc', 'other', 'HEAD~1')
  commit(repo, 'o.txt', 'other')
  cli(repo, 'switch', '-q', 'main')
  await run({ op: 'rebase', onto: 'other' })
  expect(cli(repo, 'log', '--format=%s', '-2').split('\n')).toEqual(['m.txt main', 'o.txt other'])
})

test('a rebase that conflicts stays in progress and can be aborted', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit(repo, 'a.txt', 'topic version')
  cli(repo, 'switch', '-q', 'main')
  commit(repo, 'a.txt', 'main version')
  cli(repo, 'switch', '-q', 'topic')
  await expect(run({ op: 'rebase', onto: 'main' })).rejects.toThrow()
  expect((await run({ op: 'status' })).operation).toBe('rebase')
  await run({ op: 'abort' })
  expect((await run({ op: 'status' })).operation).toBe('')
})
