import { expect, test } from 'vitest'
import {
  blockText,
  editable,
  emptyDraft,
  hasMarkers,
  isDirty,
  linesOf,
  nextOpen,
  remaining,
  resolved,
  swap,
  toggle,
  withEol,
} from '@/features/conflict/model'
import type { ConflictSegment } from '../src/shared/ipc'

const segments: ConflictSegment[] = [
  { kind: 'same', text: 'top\n' },
  { kind: 'conflict', ours: 'a\n', base: 'x\n', theirs: 'b\n' },
  { kind: 'same', text: 'mid\n' },
  { kind: 'conflict', ours: 'c', base: '', theirs: 'd' },
]

test('versions are taken in the order they are chosen, and given back', () => {
  let choice = toggle(undefined, 'theirs')
  choice = toggle(choice, 'ours')
  expect(choice).toEqual({ take: ['theirs', 'ours'] })
  expect(swap(choice!)).toEqual({ take: ['ours', 'theirs'] })
  expect(toggle(toggle(choice, 'ours'), 'theirs')).toBeUndefined()
  expect(toggle({ take: [], text: 'by hand' }, 'ours')).toEqual({ take: ['ours'] })
})

test('the file is complete only when every conflict is settled', () => {
  const d = emptyDraft(segments)
  expect([remaining(d), isDirty(d), resolved(segments, d, '\n')]).toEqual([2, false, undefined])
  d.choices[0] = { take: ['ours'] }
  expect([remaining(d), nextOpen(d, 0), nextOpen(d, 1)]).toEqual([1, 1, 1])
  // Neither version ends with a line break here, so one is put between them.
  d.choices[1] = { take: ['ours', 'theirs'] }
  expect(resolved(segments, d, '\n')).toBe('top\na\nmid\nc\nd')
  expect(nextOpen(d, 0)).toBe(-1)
  // Taking a side that deleted its lines, or writing nothing, settles a conflict too.
  d.choices[0] = { take: [], text: '' }
  expect(resolved(segments, d, '\n')).toBe('top\nmid\nc\nd')
})

test('text written by hand keeps the file apart from what follows', () => {
  const d = emptyDraft(segments)
  d.choices = [{ take: [], text: 'mine' }, { take: ['theirs'] }]
  expect(resolved(segments, d, '\r\n')).toBe('top\nmine\r\nmid\nd')
  expect(resolved(segments, { ...d, whole: 'all\n' }, '\n')).toBe('all\n')
})

test('editing starts from what is chosen, else from both versions', () => {
  const block = segments[1] as Extract<ConflictSegment, { kind: 'conflict' }>
  expect(editable(block, undefined, '\n')).toBe('a\nb\n')
  expect(editable(block, { take: ['theirs'] }, '\n')).toBe('b\n')
  expect(blockText(block, { take: [], text: 'z' }, '\n')).toBe('z')
})

test('small helpers', () => {
  expect(withEol('a\nb\r\nc', '\r\n')).toBe('a\r\nb\r\nc')
  expect(linesOf('a\r\nb\n')).toEqual(['a', 'b'])
  expect(linesOf('')).toEqual([])
  expect(linesOf('\n')).toEqual([''])
  expect([hasMarkers('a\n<<<<<<< HEAD\n'), hasMarkers('=======\n')]).toEqual([true, false])
})
