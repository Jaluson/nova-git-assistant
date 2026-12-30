// Shared setup of tests/trash/: importing it registers the hooks for the importing test file.
import { afterEach, beforeEach, vi } from 'vitest'
import { limits } from '../../src/main/git/records'
import { sizeLimits } from '../../src/main/git/trash'
import { tempRepo } from '../repo'

// Discarded changes are kept first and can be brought back; with a real Git.
export let t: ReturnType<typeof tempRepo>
export const size = { ...sizeLimits }
beforeEach(() => {
  t = tempRepo('nova-trash-')
  t.commit('first', { 'a.txt': 'a\n', 'b.txt': 'b\n', 'dir/ü c.txt': 'c\n' })
})
afterEach(() => {
  Object.assign(limits, { keep: 50, days: 30 })
  Object.assign(sizeLimits, size)
  vi.useRealTimers()
  t.done()
})
export const log = () => t.run({ op: 'trashLog' })
