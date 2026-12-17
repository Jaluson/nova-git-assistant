import { expect, it } from 'vitest'
import { SPRING, spring } from '../src/renderer/src/motion'

it('samples a spring that overshoots and settles on the target', () => {
  const { points, easing, duration } = SPRING
  expect(points[0]).toBe(0)
  expect(points.at(-1)).toBe(1)
  const peak = Math.max(...points)
  expect(peak).toBeGreaterThan(1.05)
  expect(peak).toBeLessThan(1.12)
  expect(easing.startsWith('linear(0, ')).toBe(true)
  expect(duration).toBeGreaterThan(350)
  expect(duration).toBeLessThan(600)
})

it('never overshoots when critically damped', () => {
  const { points } = spring({ stiffness: 400, damping: 40 })
  expect(Math.max(...points)).toBeLessThanOrEqual(1)
})
