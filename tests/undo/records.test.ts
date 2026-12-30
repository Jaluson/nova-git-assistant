import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { record } from '../../src/main/git/undo'
import { repo, cli, run, head, commit, log, ctxOf } from '../helpers/undo'

test('a log that cannot be written does not fail the operation', async () => {
  // A ref named refs/nova/undo blocks every refs/nova/undo/<id> (a file where a folder is needed).
  cli(repo, 'update-ref', 'refs/nova/undo', head())
  const result = await record(ctxOf(), 'create', async () => {
    cli(repo, 'branch', 'made')
    return '已创建'
  })
  expect(result).toContain('已创建')
  expect(result).toContain('未能写入操作记录')
  expect(cli(repo, 'branch', '--list', 'made')).toContain('made')
})

test('a failing operation is still recorded and rethrown', async () => {
  await expect(
    record(ctxOf(), 'create', async () => {
      cli(repo, 'branch', 'half')
      throw new Error('boom')
    }),
  ).rejects.toThrow('boom')
  expect((await log())[0]).toMatchObject({ op: 'create', refs: [{ name: 'half' }] })
})

test('a rebase that stops at a conflict is not recorded', async () => {
  cli(repo, 'switch', '-qc', 'topic')
  commit('a.txt', 'topic')
  cli(repo, 'switch', '-q', 'main')
  commit('a.txt', 'main')
  cli(repo, 'switch', '-q', 'topic')
  const before = (await log()).length
  await run({ op: 'rebase', onto: 'main' }).catch(() => undefined)
  expect(cli(repo, 'status', '--porcelain=v1', '-b')).toContain('no branch')
  // Detached mid-rebase and no branch moved yet: nothing to undo.
  expect(await log()).toHaveLength(before)
  writeFileSync(join(repo, 'a.txt'), 'resolved')
  cli(repo, 'add', '--', 'a.txt')
  await run({ op: 'continue' })
  expect(cli(repo, 'branch', '--show-current')).toBe('topic')
})

test('undo refuses bad ids and unknown entries', async () => {
  await expect(run({ op: 'undo', id: '999' })).rejects.toThrow('找不到')
})
