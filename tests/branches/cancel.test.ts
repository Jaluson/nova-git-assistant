import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { switchLimits } from '../../src/main/git'
import { repo, cli, cancelledSwitch } from '../helpers/branches'

test('a switch cancelled while it stashes puts every change back', async () => {
  expect(await cancelledSwitch('clean', 1)).toBe('操作已取消')
  // The cancel did come while the stash was being made: its commit is still among the unreachable ones.
  const loose = cli(repo, 'fsck', '--unreachable', '--no-reflogs').split('\n').flatMap((l) => /^unreachable commit (\w+)/.exec(l)?.[1] ?? [])
  expect(loose.map((h) => cli(repo, 'log', '-1', '--format=%s', h)).join('\n')).toContain('切换到 topic 前自动储藏')
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  expect(readFileSync(join(repo, 'slow.txt'), 'utf8')).toBe('local edit')
  expect(readFileSync(join(repo, 'new.txt'), 'utf8')).toBe('untracked')
  expect(cli(repo, 'stash', 'list')).toBe('')
  expect(existsSync(join(repo, '.git/index.lock'))).toBe(false)
})

test('a cancel while the files are being switched lets that finish, with the changes in the stash', async () => {
  expect(await cancelledSwitch('smudge', 1)).toBe('switched')
  expect(cli(repo, 'branch', '--show-current')).toBe('topic')
  expect(readFileSync(join(repo, 'slow.txt'), 'utf8')).toBe('topic version')
  expect(cli(repo, 'status', '--porcelain')).toBe('')
  expect(cli(repo, 'stash', 'list', '--format=%s')).toContain('切换到 topic 前自动储藏')
  expect(existsSync(join(repo, '.git/index.lock'))).toBe(false)
})

test('a cancelled switch that does not come to an end is stopped, and says where the changes are', async () => {
  const { grace } = switchLimits
  switchLimits.grace = 100
  try {
    const message = await cancelledSwitch('smudge', 5)
    expect(message).toContain('操作已取消')
    expect(message).toContain('仍在最新的一条储藏中')
  } finally {
    switchLimits.grace = grace
  }
  expect(cli(repo, 'branch', '--show-current')).toBe('main')
  expect(cli(repo, 'show', 'stash@{0}:a.txt')).toBe('local edit')
  expect(cli(repo, 'show', 'stash@{0}^3:new.txt')).toBe('untracked')
})
