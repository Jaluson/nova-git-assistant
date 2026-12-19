import { expect, it } from 'vitest'
import {
  avatarHue,
  fileKind,
  initials,
  parseRefs,
  relativeTime,
  splitPath,
} from '../src/renderer/src/format'
import { parseDiff } from '../src/renderer/src/diffParse'

/** The Chinese text of a phrase: its template with the values filled in. */
const zh = (p: { text: string; vars?: Record<string, string | number> }) =>
  p.text.replace(/\{(\w+)\}/g, (whole, name: string) => String(p.vars?.[name] ?? whole))

it('parses decorations into typed refs and hides remote HEAD', () => {
  expect(parseRefs('HEAD -> main, origin/main, origin/HEAD, tag: v1.0, feature/x', ['origin'])).toEqual([
    { kind: 'head', name: 'HEAD' },
    { kind: 'local', name: 'main' },
    { kind: 'remote', name: 'origin/main' },
    { kind: 'tag', name: 'v1.0' },
    { kind: 'local', name: 'feature/x' },
  ])
  expect(parseRefs('HEAD')).toEqual([{ kind: 'head', name: 'HEAD' }])
  expect(parseRefs('')).toEqual([])
})

it('formats relative times', () => {
  const now = Date.parse('2026-12-17T12:00:00Z')
  expect(zh(relativeTime('2026-12-17T11:59:30Z', now))).toBe('刚刚')
  expect(zh(relativeTime('2026-12-17T11:15:00Z', now))).toBe('45 分钟前')
  expect(zh(relativeTime('2026-12-17T02:00:00Z', now))).toBe('10 小时前')
  expect(zh(relativeTime('2026-12-16T08:00:00Z', now))).toBe('昨天')
  expect(zh(relativeTime('2026-12-13T12:00:00Z', now))).toBe('4 天前')
  expect(zh(relativeTime('2026-11-01T12:00:00+08:00', now))).toBe('2026-11-01')
  expect(zh(relativeTime('2027-01-01T00:00:00Z', now))).toBe('2027-01-01')
  expect(zh(relativeTime('garbage', now))).toBe('garbage')
})

it('derives initials, stable hues, file kinds and path parts', () => {
  expect(initials('Ada Lovelace')).toBe('AL')
  expect(initials('linus')).toBe('L')
  expect(initials('张三')).toBe('三')
  expect(initials('  ')).toBe('?')
  expect(avatarHue('Ada')).toBe(avatarHue('Ada'))
  expect(avatarHue('Ada')).toBeGreaterThanOrEqual(0)
  expect(avatarHue('Ada')).toBeLessThan(360)
  expect(fileKind('src/a.TSX')).toBe('code')
  expect(fileKind('.gitignore')).toBe('config')
  expect(fileKind('Makefile')).toBe('file')
  expect(splitPath('a/b/c.ts')).toEqual(['a/b/', 'c.ts'])
  expect(splitPath('c.ts')).toEqual(['', 'c.ts'])
})

it('parses a diff into hunks with line numbers and drops raw headers', () => {
  const diff = [
    'diff --git a/x b/x',
    'index 1..2 100644',
    '--- a/x',
    '+++ b/x',
    '@@ -1,3 +1,3 @@ function main()',
    ' keep',
    '-old',
    '+new',
    '\\ No newline at end of file',
    '@@ -10 +10,2 @@',
    ' ten',
    '+eleven',
    '',
  ].join('\n')
  const parsed = parseDiff(diff)
  expect(parsed).toMatchObject({ added: 2, removed: 1, binary: false, notes: [] })
  expect(parsed.hunks).toHaveLength(2)
  expect(parsed.hunks[0]).toMatchObject({ header: '@@ -1,3 +1,3 @@', section: 'function main()' })
  expect(parsed.hunks[0].lines).toEqual([
    { kind: 'same', text: 'keep', old: 1, new: 1 },
    { kind: 'del', text: 'old', old: 2 },
    { kind: 'add', text: 'new', new: 2 },
    { kind: 'note', text: '文件末尾没有换行' },
  ])
  expect(parsed.hunks[1].lines.at(-1)).toEqual({ kind: 'add', text: 'eleven', new: 11 })
})

it('reports binary files, file modes and empty input', () => {
  expect(parseDiff('')).toEqual({ hunks: [], notes: [], binary: false, added: 0, removed: 0 })
  const binary = parseDiff('diff --git a/b b/b\nnew file mode 100644\nBinary files /dev/null and b/b differ\n')
  expect(binary.binary).toBe(true)
  expect(binary.notes).toEqual([{ text: '新文件 · {mode}', vars: { mode: '100644' } }])
  expect(parseDiff('diff --git a/s b/s\nold mode 100644\nnew mode 100755\n').notes.map(zh)).toEqual([
    '原权限 100644',
    '新权限 100755',
  ])
})
