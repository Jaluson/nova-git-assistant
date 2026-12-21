import { expect, it } from 'vitest'
import type { Status } from '../src/shared/ipc'
import { ipcError, remoteStates, tagState, tagSync, unpushedTags } from '../src/renderer/src/useTagRemotes'

const tag = (name: string, object: string) => ({ name, hash: 'c'.repeat(40), object })

it('tells a remote that has a tag from one that lacks it or holds another of that name', () => {
  const answer = { tags: { v1: 'aaa', v2: 'bbb' } }
  expect(tagState(answer, tag('v1', 'aaa'))).toBe('ok')
  expect(tagState(answer, tag('v2', 'zzz'))).toBe('diff')
  expect(tagState(answer, tag('v3', 'aaa'))).toBe('none')
})

it('lists the answers remote by remote, and marks a remote that could not answer', () => {
  const remotes = [{ name: 'origin' }, { name: 'backup' }, { name: 'new' }]
  const answers = { origin: { tags: { v1: 'aaa' } }, backup: { error: '无法连接' } }
  // "new" was not asked: it is left out rather than called a remote that lacks the tag.
  expect(remoteStates(remotes, answers, tag('v1', 'aaa'))).toEqual([
    { remote: 'origin', state: 'ok' },
    { remote: 'backup', state: 'error', error: '无法连接' },
  ])
  expect(remoteStates(remotes, undefined, tag('v1', 'aaa'))).toEqual([])
})

it('sums a tag up by the worst answer', () => {
  expect(tagSync([])).toBeUndefined()
  expect(tagSync([{ remote: 'a', state: 'ok' }])).toBe('ok')
  expect(tagSync([{ remote: 'a', state: 'ok' }, { remote: 'b', state: 'error' }])).toBe('error')
  expect(tagSync([{ remote: 'a', state: 'error' }, { remote: 'b', state: 'none' }])).toBe('none')
  expect(tagSync([{ remote: 'a', state: 'none' }, { remote: 'b', state: 'diff' }])).toBe('diff')
})

it('names the tags some remote lacks, ignoring a remote that gave no answer', () => {
  const status = { tags: [tag('v1', 'aaa'), tag('v2', 'bbb'), tag('v3', 'ccc')] } as Status
  expect(unpushedTags(status, undefined)).toBeUndefined()
  const answers = { origin: { tags: { v1: 'aaa', v2: 'bbb' } }, backup: { tags: { v1: 'aaa' } }, down: { error: 'x' } }
  expect([...unpushedTags(status, answers)!]).toEqual(['v2', 'v3'])
  // Only remotes that failed: nothing is known, so nothing is called pushed or unpushed.
  expect(unpushedTags(status, { down: { error: 'x' } })).toBeUndefined()
})

it('strips the Electron wrapper from an error message', () => {
  expect(ipcError(new Error("Error invoking remote method 'nova:run': Error: 远程不存在"))).toBe('远程不存在')
  expect(ipcError('Error: x')).toBe('x')
})
