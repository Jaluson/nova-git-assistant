import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { repo, cli, run, status, commit } from '../helpers/git'

test('history filters, diff context and whitespace, and file contents for previews', async () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)
  writeFileSync(join(repo, 'long.txt'), lines.join('\n') + '\n')
  await run({ op: 'stage', files: ['long.txt'] })
  await run({ op: 'commit', message: 'Add long file' })
  await commit('Tweak file')
  cli(repo, '-c', 'user.name=Other', '-c', 'user.email=other@example.invalid', 'commit', '--allow-empty', '-m', 'Other work')
  expect((await run({ op: 'history', query: '', skip: 0, author: 'other' })).map((c) => c.subject)).toEqual(['Other work'])
  const touched = await run({ op: 'history', query: '', skip: 0, path: 'long.txt' })
  expect(touched).toMatchObject([{ subject: 'Add long file', graphParents: [], graphHead: true }])
  expect((await run({ op: 'history', query: 'TWEAK', skip: 0, days: 1 })).map((c) => c.subject)).toEqual(['Tweak file'])
  await expect(run({ op: 'history', query: '', skip: 0, path: '../outside' })).rejects.toThrow()
  const [latest] = await run({ op: 'history', query: '', skip: 0 })
  expect(latest).toMatchObject({ author: 'Other', committer: 'Other' })

  lines[19] = 'line  20'
  lines[30] = 'changed 31'
  writeFileSync(join(repo, 'long.txt'), lines.join('\n') + '\n')
  const narrow = await run({ op: 'diff', path: 'long.txt', side: 'work' })
  expect(narrow.match(/^@@/gm)).toHaveLength(2)
  const wide = await run({ op: 'diff', path: 'long.txt', side: 'work', context: 20 })
  expect(wide.match(/^@@/gm)).toHaveLength(1)
  expect(wide).toContain(' line 1\n')
  const spaced = await run({ op: 'diff', path: 'long.txt', side: 'work', ignoreSpace: true })
  expect(spaced.match(/^@@/gm)).toHaveLength(1)
  expect(spaced).not.toContain('line  20')

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])
  writeFileSync(join(repo, 'logo.png'), png)
  await run({ op: 'stage', files: ['logo.png'] })
  await run({ op: 'commit', message: 'Add logo' })
  const head = (await status()).head!
  expect(await run({ op: 'blob', path: 'logo.png', side: 'commit', hash: head })).toEqual({
    before: undefined,
    after: png.toString('base64'),
  })
  writeFileSync(join(repo, 'logo.png'), Buffer.from([1, 2]))
  expect(await run({ op: 'blob', path: 'logo.png', side: 'work' })).toEqual({
    before: png.toString('base64'),
    after: Buffer.from([1, 2]).toString('base64'),
  })
  await expect(run({ op: 'blob', path: '../x.png', side: 'work' })).rejects.toThrow()
})

test('lineStats counts unstaged and staged lines per file, binary and renamed files included', async () => {
  const lineStats = () => run({ op: 'lineStats', work: true, index: true })
  expect(await lineStats()).toEqual({ work: [], index: [] })
  writeFileSync(join(repo, 'text.txt'), 'one\ntwo\n')
  writeFileSync(join(repo, 'bin.dat'), Buffer.from([0, 1, 2]))
  await run({ op: 'stage', files: ['text.txt', 'bin.dat'] })
  await run({ op: 'commit', message: 'base' })

  writeFileSync(join(repo, 'text.txt'), 'one\nthree\nfour\n')
  writeFileSync(join(repo, 'bin.dat'), Buffer.from([0, 9, 9, 9]))
  writeFileSync(join(repo, 'untracked.txt'), 'new\n')
  const unstaged = await lineStats()
  expect(unstaged.work).toEqual(
    expect.arrayContaining([
      { path: 'text.txt', added: 2, removed: 1 },
      { path: 'bin.dat', added: -1, removed: -1 },
    ]),
  )
  expect(unstaged.work.map((c) => c.path)).not.toContain('untracked.txt')
  expect(unstaged.index).toEqual([])

  await run({ op: 'stage', files: ['text.txt'] })
  const staged = await lineStats()
  expect(staged.index).toEqual([{ path: 'text.txt', added: 2, removed: 1 }])
  expect(staged.work.map((c) => c.path)).toEqual(['bin.dat'])

  cli(repo, 'mv', '--', 'text.txt', 'renamed.txt')
  cli(repo, 'add', '-A')
  // A rename is keyed by its new path, and a binary file staged alongside it stays binary.
  const renamed = (await lineStats()).index
  expect(renamed.map((c) => c.path)).toEqual(expect.arrayContaining(['renamed.txt']))
  expect(renamed.every((c) => c.path !== '')).toBe(true)
  expect(renamed).toContainEqual({ path: 'bin.dat', added: -1, removed: -1 })
}, 30000)

test('lineStats reads only the sides it is asked for', async () => {
  writeFileSync(join(repo, 'text.txt'), 'one\n')
  await run({ op: 'stage', files: ['text.txt'] })
  await run({ op: 'commit', message: 'base' })
  writeFileSync(join(repo, 'text.txt'), 'one\ntwo\n')
  await run({ op: 'stage', files: ['text.txt'] })
  writeFileSync(join(repo, 'text.txt'), 'one\ntwo\nthree\n')

  expect(await run({ op: 'lineStats', work: false, index: false })).toEqual({ work: [], index: [] })
  expect(await run({ op: 'lineStats', work: true, index: false })).toEqual({
    work: [{ path: 'text.txt', added: 1, removed: 0 }],
    index: [],
  })
  expect(await run({ op: 'lineStats', work: false, index: true })).toEqual({
    work: [],
    index: [{ path: 'text.txt', added: 1, removed: 0 }],
  })
})
