import { join } from 'node:path'
import { expect, test } from 'vitest'
import { steps } from '../../src/main/git/undo'
import { base, repo, cli, run, head, commitVia, log } from '../helpers/undo'

test('undo and redo walk the log like two stacks', () => {
  // Newest first, as the log lists them.
  const log = (...e: { id: string; undoes?: string }[]) => [...e].reverse()
  expect(steps(log({ id: '1' }, { id: '2' }, { id: '3' }))).toEqual({ back: '3', forward: undefined })
  // Undoing 3, then 2: the next step back is 1; the next redo undoes the undo of 2.
  const undone = log({ id: '1' }, { id: '2' }, { id: '3' }, { id: '4', undoes: '3' }, { id: '5', undoes: '2' })
  expect(steps(undone)).toEqual({ back: '1', forward: '5' })
  // Redoing 2 (undoing 5) makes that redo the next step back; the undo of 3 is the next redo.
  expect(steps([{ id: '6', undoes: '5' }, ...undone])).toEqual({ back: '6', forward: '4' })
  // A new operation empties the redo stack.
  expect(steps([{ id: '6' }, ...undone])).toEqual({ back: '6', forward: undefined })
  // Undoing an older entry out of order is an ordinary operation.
  expect(steps(log({ id: '1' }, { id: '2' }, { id: '3', undoes: '1' }))).toEqual({ back: '3', forward: undefined })
  // Once pruning removed what an undo undid, neither step re-applies it.
  expect(steps(log({ id: '4', undoes: '3' }, { id: '5' }))).toEqual({ back: '5', forward: undefined })
  expect(steps(log({ id: '4', undoes: '3' }))).toEqual({ back: undefined, forward: undefined })
})

test('a branch another working tree has checked out is not moved under it', async () => {
  cli(repo, 'switch', '-qc', 'side')
  await commitVia('s.txt', 'side')
  const tip = head()
  cli(repo, 'switch', '-q', 'main')
  const other = join(base, 'other')
  cli(repo, 'worktree', 'add', '-q', other, 'side')
  const entry = (await log()).find((e) => e.op === 'commit')!
  expect(entry).toMatchObject({ undoable: false, reason: expect.stringContaining('其他工作树') })
  await expect(run({ op: 'undo', id: entry.id })).rejects.toThrow(/其他工作树/)
  expect(cli(repo, 'rev-parse', 'side')).toBe(tip)
})

test('undoing the deletion of a branch brings its upstream back', async () => {
  cli(repo, 'branch', 'topic')
  cli(repo, 'push', '-q', '-u', 'origin', 'topic')
  const upstream = () => cli(repo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/topic')
  await run({ op: 'delete', name: 'topic' })
  await run({ op: 'undo', id: (await log())[0]!.id })
  expect(upstream()).toBe('origin/topic')
  // Redone, the branch goes with its settings; undone once more, both are back.
  await run({ op: 'undo', id: (await log())[0]!.id })
  expect(cli(repo, 'config', '--local', '--list')).not.toContain('branch.topic.')
  await run({ op: 'undo', id: (await log())[0]!.id })
  expect(upstream()).toBe('origin/topic')
})
