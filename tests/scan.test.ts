import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { scanRepos } from '../src/main/scan'

let root: string
const repo = (...parts: string[]) => {
  const dir = join(root, ...parts)
  mkdirSync(join(dir, '.git'), { recursive: true })
  return dir
}
const found = async (options = {}) => {
  const r = await scanRepos(root, options)
  return { ...r, found: r.found.map((f) => relative(root, f.path).replace(/\\/g, '/')) }
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nova-scan-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('finds repositories below a folder, breadth first, without looking inside the ones it found', async () => {
  repo('apps', 'web')
  repo('apps', 'web', 'packages', 'nested')
  repo('tools')
  repo('deep', 'a', 'b', 'c')
  // A worktree or submodule has a .git file.
  mkdirSync(join(root, 'worktree'))
  writeFileSync(join(root, 'worktree', '.git'), 'gitdir: ../tools/.git/worktrees/w\n')
  mkdirSync(join(root, 'empty', 'folder'), { recursive: true })
  expect(await found()).toEqual({ found: ['apps/web', 'deep/a/b/c', 'tools', 'worktree'], partial: false })
})

test('skips dependency and hidden folders, and stops at the depth limit', async () => {
  repo('node_modules', 'lib')
  repo('.cache', 'thing')
  repo('a', 'b', 'c', 'd', 'e')
  repo('a', 'x')
  expect((await found()).found).toEqual(['a/x'])
  expect((await found({ depth: 5 })).found).toEqual(['a/b/c/d/e', 'a/x'])
})

test('never follows symbolic links, so a link cannot pull in folders from elsewhere or loop', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'nova-scan-out-'))
  try {
    mkdirSync(join(outside, 'secret', '.git'), { recursive: true })
    mkdirSync(join(root, 'real'))
    symlinkSync(outside, join(root, 'real', 'link'), 'junction')
    symlinkSync(root, join(root, 'real', 'loop'), 'junction')
    repo('real', 'mine')
    expect((await found()).found).toEqual(['real/mine'])
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})

test('a scan that finds too much stops and says the list is partial; it can be cancelled', async () => {
  for (let i = 0; i < 5; i++) repo('r' + i)
  expect(await found({ limit: 3 })).toEqual({ found: ['r0', 'r1', 'r2'], partial: true })
  expect((await found({ budget: 2 })).partial).toBe(true)
  const stop = new AbortController()
  stop.abort()
  await expect(scanRepos(root, { signal: stop.signal })).rejects.toThrow()
})

test('the folder picked may itself be a repository', async () => {
  mkdirSync(join(root, '.git'))
  repo('inner')
  expect((await found()).found).toEqual([''])
})
