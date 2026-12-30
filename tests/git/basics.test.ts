import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { parseTrack } from '../../src/main/git'
import { repo, git, cli, run, status } from '../helpers/git'

test('unborn index, literal paths, both diff sides, discard, history and rename', async () => {
  expect(await git.version()).toMatch(/^git version/)
  const sub = join(repo, 'sub')
  mkdirSync(sub)
  expect(await git.root(sub)).toBe(repo)
  const history = { op: 'history', skip: 0, query: '' } as const
  expect(await run(history)).toEqual([])
  const path = '-中文 [a]  x',
    files = [path]
  writeFileSync(join(repo, path), 'first\n')
  writeFileSync(join(repo, '-中文 a  x'), 'other')
  expect((await status()).changes).toContainEqual({ path, x: '?', y: '?', conflict: false })
  expect(await run({ op: 'diff', side: 'work', path })).toContain('+first')
  await run({ op: 'stage', files })
  expect(cli(repo, 'diff', '--cached', '--name-only', '-z')).toBe(path + '\0')
  await run({ op: 'unstage', files })
  expect(cli(repo, 'ls-files')).toBe('')
  await run({ op: 'stage', files })
  writeFileSync(join(repo, path), 'second\n')
  expect((await status()).changes).toContainEqual({ path, x: 'A', y: 'M', conflict: false })
  expect(await run({ op: 'diff', side: 'index', path })).toContain('+first')
  expect(await run({ op: 'diff', side: 'work', path })).toContain('+second')
  await run({ op: 'discard', files })
  expect(readFileSync(join(repo, path), 'utf8')).toBe('first\n')
  const message = 'First [x]\n\nbody'
  await run({ op: 'commit', message })
  const [entry] = await run({ ...history, query: '[X]' })
  expect(entry).toMatchObject({ subject: 'First [x]', parents: [], author: 'Tester' })
  expect(await run({ ...history, skip: 1 })).toEqual([])
  expect(await run({ op: 'detail', hash: entry.hash })).toEqual({
    message,
    files: [{ path, status: 'A', added: 1, removed: 0 }],
  })
  expect(await run({ op: 'diff', side: 'commit', hash: entry.hash, path })).toContain('+first')
  cli(repo, 'mv', '--', path, 'new')
  expect((await status()).changes).toContainEqual({
    path: 'new',
    oldPath: path,
    x: 'R',
    y: '.',
    conflict: false,
  })
  await run({ op: 'unstage', files: ['new'] })
  expect(cli(repo, 'diff', '--cached')).toBe('')
}, 30000)

test('pages history by 50 and redacts each field without losing record boundaries', async () => {
  const input = Array.from({ length: 51 }, (_, i) => {
    const subject = `commit ${i} token=hidden`
    return `commit refs/heads/main\ncommitter Tester <tester@example.invalid> 1700000000 +0000\ndata ${subject.length}\n${subject}\n\n`
  }).join('')
  execFileSync('git', ['fast-import', '--quiet'], { cwd: repo, input })
  const first = await run({ op: 'history', skip: 0, query: '' })
  const next = await run({ op: 'history', skip: 50, query: '' })
  expect(first).toHaveLength(50)
  expect(next).toHaveLength(1)
  expect(next[0].subject).toBe('commit 0 token=***')
  expect(first[49].parents).toEqual([next[0].hash])
})

test('detail reports renames, binary files and line stats', async () => {
  writeFileSync(join(repo, 'a.txt'), 'one\ntwo\nthree\nfour\nfive\n')
  writeFileSync(join(repo, 'bin'), Buffer.from([0, 1, 2, 0, 3]))
  cli(repo, 'add', '.')
  cli(repo, 'commit', '-qm', 'base')
  cli(repo, 'mv', 'a.txt', 'b.txt')
  writeFileSync(join(repo, 'b.txt'), 'one\ntwo\nthree\nfour\nsix\n')
  writeFileSync(join(repo, 'bin'), Buffer.from([0, 9, 9, 0]))
  cli(repo, 'add', '-A')
  cli(repo, 'commit', '-qm', 'move')
  const head = cli(repo, 'rev-parse', 'HEAD')
  const { files } = await run({ op: 'detail', hash: head })
  expect(files).toContainEqual({ path: 'b.txt', oldPath: 'a.txt', status: 'R', added: 1, removed: 1 })
  expect(files).toContainEqual({ path: 'bin', status: 'M', added: -1, removed: -1 })
})

test('parses upstream tracking counts', () => {
  expect(parseTrack('')).toEqual({ ahead: 0, behind: 0 })
  expect(parseTrack('ahead 2')).toEqual({ ahead: 2, behind: 0 })
  expect(parseTrack('ahead 3, behind 14')).toEqual({ ahead: 3, behind: 14 })
  expect(parseTrack('gone')).toEqual({ ahead: 0, behind: 0 })
})
