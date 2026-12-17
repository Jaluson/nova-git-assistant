import { expect, it } from 'vitest'
import { commitGraph } from '../src/renderer/src/commitGraph'

function graph(...lines: string[]) {
  return commitGraph(
    lines.map((line) => {
      const [hash, ...parents] = line.split(' ')
      return { hash, parents }
    }),
  )
}

it('keeps a shared ancestor in one lane across a merge', () => {
  const { width, rows } = graph('m a b', 'b r', 'a r', 'r')
  expect(width).toBe(2)
  expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 1])
  expect(rows.map((r) => r.targets)).toEqual([[0, 1], [1], [1], []])
  expect(rows.map((r) => r.through)).toEqual([[], [0], [1], []])
  expect(rows.map((r) => r.incoming)).toEqual([false, true, true, true])
})

it('does not join unrelated search matches or allocate lanes for missing parents', () => {
  const page = graph('a x', 'b y', 'c z')
  expect(page.width).toBe(1)
  expect(page.rows.every((r) => r.external && !r.incoming && !r.targets.length)).toBe(true)
  expect(graph('a x', 'b y', 'c z', 'x').rows[3].incoming).toBe(true)
})

it('reuses empty lanes during octopus merges and preserves other branches', () => {
  const { rows, width } = graph('m a b c', 'b', 'x y', 'a y', 'c y', 'y')
  expect(width).toBe(3)
  expect(rows[0].targets).toEqual([0, 1, 2])
  expect(rows[2]).toMatchObject({ lane: 1, through: [0, 2], incoming: false })
  expect(rows[5]).toMatchObject({ lane: 1, through: [], external: false })
  expect(graph().width).toBe(0)
})
