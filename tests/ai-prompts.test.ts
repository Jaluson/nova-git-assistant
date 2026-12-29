import { expect, test } from 'vitest'
import { explainPrompt, mergePrompt, parseArrange, parseMerge, parseSplit, plain, scrub } from '../src/main/ai/prompts'
import { unsent } from '../src/main/git'

const answer = (result: string, reason = 'both') => `<reason>${reason}</reason>\n<result>${result}</result>`
const merge = (result: string, ours = 'a\n', theirs = 'b\n') => parseMerge(answer(result), ours, theirs)

test('a merge keeps its indentation and ends like the versions do', () => {
  expect(merge('\n  if (x) {\n\ty()\n  }\n')).toEqual({ reason: 'both', text: '  if (x) {\n\ty()\n  }\n' })
  // The last lines of a file without a line break at its end stay without one.
  expect(merge('\nc\n', 'a', 'b').text).toBe('c')
  expect(merge('\r\nc\r\nd\r\n').text).toBe('c\nd\n')
})

test('nothing between the tags removes the lines, a blank line stays a blank line', () => {
  expect(merge('').text).toBe('')
  expect(merge('\n').text).toBe('')
  expect(merge('\n\n').text).toBe('\n')
})

test('a code fence around a merge is taken off unless the file has fences of its own', () => {
  expect(merge('\n```ts\nconst a = 1\n```\n').text).toBe('const a = 1\n')
  expect(merge('\n```sh\nnpm ci\n```\n', '```sh\nnpm i\n```\n').text).toBe('```sh\nnpm ci\n```\n')
})

test('reasoning before a merge is dropped, and a closing tag inside the lines is kept', () => {
  const thought = '<think><result>wrong</result></think>\n' + answer('\nconst end = "</result>"\n')
  expect(parseMerge(thought, 'a\n', 'b\n').text).toBe('const end = "</result>"\n')
})

test('an answer without the result tags is refused', () => {
  expect(() => parseMerge('const a = 1', 'a\n', 'b\n')).toThrow(/格式/)
  expect(() => parseMerge('<result>\nconst a = 1', 'a\n', 'b\n')).toThrow(/格式/)
})

test('an explanation is tidied, and an empty one is refused', () => {
  expect(plain('<think>hm</think>\r\n- one\r\n- two\r\n')).toBe('- one\n- two')
  expect(() => plain('<think>only</think>')).toThrow(/没有给出内容/)
})

test('a conflict is sent with a few lines around it, and not at all when it is too long', () => {
  const lines = (name: string) => Array.from({ length: 50 }, (_, i) => `${name}${i + 1}\n`).join('')
  const input = { path: 'a.ts', before: lines('before'), base: 'x\n', ours: 'y\n', theirs: 'z\n', after: lines('after') }
  const { prompt } = mergePrompt(input, false)
  expect(prompt).toContain('before31\n')
  expect(prompt).not.toContain('before30\n')
  expect(prompt).toContain('after20')
  expect(prompt).not.toContain('after21')
  expect(() => mergePrompt({ ...input, ours: 'y'.repeat(30_001) }, false)).toThrow(/太大/)
})

test('an explanation says when only part of a change was read', () => {
  const diff = 'diff --git a/a b/a\n' + '+x\n'.repeat(10_000)
  expect(explainPrompt({ files: 'M\ta', diff }, false).truncated).toBe(true)
  expect(explainPrompt({ files: 'M\ta', diff: 'diff --git a/a b/a\n+x\n' }, false).truncated).toBe(false)
})

test('files that usually hold secrets are told by their names', () => {
  for (const path of ['.env', 'conf/.ENV.local', 'prod.env', 'a/b/key.pem', 'id_rsa.pub', 'package-lock.json', 'infra/prod.tfstate.backup'])
    expect(unsent(path), path).toBe(true)
  for (const path of ['secrets.ts', 'environment.ts', 'src/key.ts', 'credentials/readme.md', 'envoy.yaml'])
    expect(unsent(path), path).toBe(false)
})

test('an error is sent without credentials, addresses or the folders of this computer', () => {
  const places = { home: 'C:\\Users\\Ann', repos: ['C:\\Users\\Ann\\work\\shop', 'D:\\code\\a+b (x)'] }
  const error = [
    'fatal: unable to access https://ann:hunter2@host.example/shop.git',
    'error: could not lock c:/users/ann/work/shop/.git/index',
    'hint: see C:\\Users\\Ann\\.gitconfig and D:/code/a+b (x)/readme',
    'Author: ann@corp.example',
  ].join('\n')
  expect(scrub(error, places)).toBe(
    [
      'fatal: unable to access https://***@host.example/shop.git',
      'error: could not lock <repo>/.git/index',
      'hint: see ~\\.gitconfig and <repo>/readme',
      'Author: <email>',
    ].join('\n'),
  )
})

const json = (value: unknown) => `Here you are:\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``

test('a split holds every file once, whatever the answer names', () => {
  const groups = [
    { message: 'one', files: ['a', 'ghost'] },
    { message: 'two', files: ['b', 'a'] },
    { message: ' ', files: ['c'] },
  ]
  expect(parseSplit(json({ reason: 'why', groups }), ['a', 'b', 'c', 'd'])).toEqual({
    reason: 'why',
    // `c` came with a group without a message and `d` with none: both go with the first.
    groups: [
      { message: 'one', files: ['a', 'c', 'd'] },
      { message: 'two', files: ['b'] },
    ],
  })
  expect(parseSplit(json({ groups: [{ message: 'all', files: ['a', 'b'] }] }), ['a', 'b']).groups).toEqual([])
  expect(() => parseSplit('no idea', ['a'])).toThrow(/格式/)
})

const hashes = ['a', 'b', 'c'].map((c) => c.repeat(40))
const [a, b, c] = hashes as [string, string, string]
const arrange = (...commits: { hash: string; action: string; message?: string }[]) =>
  parseArrange(json({ reason: 'r', commits }), hashes)

test('a tidy plan keeps the messages the rebase panel will use', () => {
  const short = (hash: string) => hash.slice(0, 7)
  const squashed = arrange(
    { hash: short(a), action: 'pick', message: 'both' },
    { hash: short(b), action: 'squash', message: 'ignored' },
    { hash: short(c), action: 'pick', message: 'better' },
  )
  expect(squashed.plan).toEqual([
    { hash: a, action: 'pick', message: 'both' },
    { hash: b, action: 'squash' },
    // Nothing is squashed into it, so a new message means rewording.
    { hash: c, action: 'reword', message: 'better' },
  ])
  const fixed = arrange({ hash: a, action: 'pick', message: 'new' }, { hash: b, action: 'fixup' }, { hash: c, action: 'reword' })
  expect(fixed.plan).toEqual([
    { hash: a, action: 'reword', message: 'new' },
    { hash: b, action: 'fixup' },
    { hash: c, action: 'pick' },
  ])
  expect(arrange(...hashes.map((hash) => ({ hash, action: 'pick' }))).plan).toEqual([])
})

test('a tidy plan that loses, repeats or invents a commit is refused', () => {
  const pick = (hash: string) => ({ hash, action: 'pick' })
  expect(() => arrange(pick(a), pick(b))).toThrow(/格式/)
  expect(() => arrange(pick(a), pick(b), pick(b))).toThrow(/格式/)
  expect(() => arrange(pick(a), pick(b), pick('d'.repeat(40)))).toThrow(/格式/)
  expect(() => arrange(pick(a), pick(b), pick('c'))).toThrow(/格式/)
  expect(() => arrange({ hash: a, action: 'fixup' }, pick(b), pick(c))).toThrow(/格式/)
  expect(() => arrange({ hash: a, action: 'drop' }, pick(b), pick(c))).toThrow(/格式/)
})
