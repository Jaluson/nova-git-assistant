import { expect, it } from 'vitest'
import { inlineCode, isPersonTrailer, parseMessage } from '../src/renderer/src/commitMessage'
import { highlight, langOf } from '../src/renderer/src/highlight'
import { changedRanges, pairLines, whitespaceOnly } from '../src/renderer/src/wordDiff'
import { parseDiff, splitRows } from '../src/renderer/src/diffParse'
import { branchFolders, dayGroup, groupRemoteBranches, splitMatches, splitMiddle } from '../src/renderer/src/format'

/** The Chinese text of a phrase: its template with the values filled in. */
const zh = (p: { text: string; vars?: Record<string, string | number> }) =>
  p.text.replace(/\{(\w+)\}/g, (whole, name: string) => String(p.vars?.[name] ?? whole))

it('splits a commit body into lists, paragraphs and trailers', () => {
  const body = [
    '- first item with `code`',
    '- second item',
    '  continued',
    '',
    'A paragraph',
    'over two lines.',
    '',
    '1. one',
    '2. two',
    '',
    'Co-Authored-By: Claude <noreply@example.invalid>',
    'Refs: #12',
  ].join('\n')
  const { blocks, trailers } = parseMessage(body)
  expect(blocks).toEqual([
    { kind: 'list', ordered: false, items: ['first item with `code`', 'second item continued'] },
    { kind: 'p', text: 'A paragraph\nover two lines.' },
    { kind: 'list', ordered: true, items: ['one', 'two'] },
  ])
  expect(trailers).toEqual([
    {
      key: 'Co-Authored-By',
      value: 'Claude <noreply@example.invalid>',
      name: 'Claude',
      email: 'noreply@example.invalid',
    },
    { key: 'Refs', value: '#12' },
  ])
  expect(trailers.map(isPersonTrailer)).toEqual([true, false])
  expect(inlineCode('a `b` c')).toEqual(['a ', 'b', ' c'])
})

it('keeps a last paragraph that is not entirely trailers as text', () => {
  const { blocks, trailers } = parseMessage('Note: this is prose\nand more prose')
  expect(trailers).toEqual([])
  expect(blocks).toEqual([{ kind: 'p', text: 'Note: this is prose\nand more prose' }])
  expect(parseMessage('')).toEqual({ blocks: [], trailers: [] })
})

it('highlights common languages and carries block comments across lines', () => {
  expect(langOf('src/a.tsx')).toBe('c')
  expect(langOf('x/Makefile')).toBe('hash')
  expect(langOf('readme.MD')).toBe('md')
  expect(langOf('bin.dat')).toBe('plain')
  const { tokens } = highlight('const x = foo("hi", 42) // note', 'c')
  const cls = (text: string) => tokens.find((t) => t.text === text)?.cls
  expect(cls('const')).toBe('kw')
  expect(cls('foo')).toBe('fn')
  expect(cls('"hi"')).toBe('str')
  expect(cls('42')).toBe('num')
  expect(cls('// note')).toBe('com')
  expect(tokens.map((t) => t.text).join('')).toBe('const x = foo("hi", 42) // note')
  const open = highlight('a /* start', 'c')
  expect(open.state).toBe('block')
  const next = highlight('still */ b', 'c', open.state)
  expect(next.tokens[0]).toEqual({ text: 'still */', cls: 'com' })
  expect(next.state).toBe('')
  expect(highlight('"key": true', 'json').tokens.map((t) => t.cls)).toEqual(['prop', undefined, 'lit'])
  expect(highlight('<div class="a">', 'markup').tokens.find((t) => t.text === 'div')?.cls).toBe('tag')
  expect(highlight('# 标题', 'md').tokens[0].cls).toBe('kw')
})

it('marks the changed words between two lines', () => {
  const [left, right] = changedRanges('const ready = false', 'const ready = true')!
  expect('const ready = false'.slice(...left[0])).toBe('false')
  expect('const ready = true'.slice(...right[0])).toBe('true')
  expect(changedRanges('abc', 'abc')).toEqual([[], []])
  // Nothing in common: highlighting every word would only add noise.
  expect(changedRanges('alpha beta', 'gamma delta')).toBeUndefined()
  expect(whitespaceOnly('a  b', 'a b')).toBe(true)
  expect(whitespaceOnly('a b', 'a b')).toBe(false)
})

it('pairs deletions with additions and lays hunks out side by side', () => {
  const diff = parseDiff(
    ['@@ -1,4 +1,4 @@', ' keep', '-old1', '-old2', '+new1', ' tail', '\\ No newline at end of file', '@@ -10,2 +10,3 @@', ' x', '+y', ' z'].join('\n'),
  )
  const [first, second] = diff.hunks
  expect(first.hidden).toBe(0)
  // Old lines 5–9 sit between the hunks.
  expect(second.hidden).toBe(5)
  expect(second.oldStart).toBe(10)
  expect([...pairLines(first.lines)]).toEqual([
    [1, 3],
    [3, 1],
  ])
  expect(splitRows(first.lines)).toEqual([
    { left: 0, right: 0 },
    { left: 1, right: 3 },
    { left: 2, right: undefined },
    { left: 4, right: 4 },
    { left: 5 },
  ])
})

it('keeps duplicate names, nested remote prefixes and unmatched refs distinct before folding folders', () => {
  const refs = ['origin/main', 'team/main', 'team/ui/main', 'origin/feat/a', 'origin/feat/b', 'original/main']
    .map((name) => ({ name }))
  const { byRemote, unmatched } = groupRemoteBranches(['origin', 'team', 'team/ui'], refs)
  expect(byRemote.get('origin')).toEqual([refs[0], refs[3], refs[4]])
  expect(byRemote.get('team')).toEqual([refs[1]])
  expect(byRemote.get('team/ui')).toEqual([refs[2]])
  expect(unmatched).toEqual([{ name: 'original/main' }])
  const origin = byRemote.get('origin')!.map((ref) => ({ name: ref.name.slice('origin/'.length), ref }))
  expect(branchFolders(origin)[1].items.map(({ ref }) => ref.name)).toEqual(['origin/feat/a', 'origin/feat/b'])
})

it('groups days, splits names for middle truncation, folders and matches', () => {
  const now = new Date(2026, 11, 17, 15).getTime()
  expect(zh(dayGroup(new Date(2026, 11, 17, 1).toISOString(), now))).toBe('今天')
  expect(zh(dayGroup(new Date(2026, 11, 16, 23).toISOString(), now))).toBe('昨天')
  expect(zh(dayGroup(new Date(2026, 11, 12).toISOString(), now))).toBe('近 7 天')
  expect(zh(dayGroup(new Date(2026, 9, 3).toISOString(), now))).toBe('2026 年 10 月')
  expect(splitMiddle('main')).toEqual(['main', ''])
  expect(splitMiddle('feat/nova-git-desktop')).toEqual(['feat/nova-git', '-desktop'])
  expect(splitMiddle('feature/login')).toEqual(['feature/login', ''])
  expect(splitMiddle('release/2026.12')).toEqual(['release/', '2026.12'])
  const groups = branchFolders([{ name: 'main' }, { name: 'feat/a' }, { name: 'fix/x' }, { name: 'feat/b' }])
  expect(groups).toEqual([
    { items: [{ name: 'main' }] },
    { folder: 'feat', items: [{ name: 'feat/a' }, { name: 'feat/b' }] },
    { items: [{ name: 'fix/x' }] },
  ])
  expect(splitMatches('Fix the fix', 'fix')).toEqual(['', 'Fix', ' the ', 'fix', ''])
  expect(splitMatches('abc', '')).toEqual(['abc'])
})
