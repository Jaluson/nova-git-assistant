import { expect, it } from 'vitest'
import { SPRING, spring } from '../src/renderer/src/motion'

it('samples the app spring: near critically damped, settles quickly without a visible bounce', () => {
  const { points, easing, duration } = SPRING
  expect(points[0]).toBe(0)
  expect(points.at(-1)).toBe(1)
  // ζ ≈ 0.95: any overshoot is below 0.1%, so nothing rebounds past its target.
  expect(Math.max(...points)).toBeLessThan(1.001)
  expect(easing.startsWith('linear(0, ')).toBe(true)
  expect(duration).toBeGreaterThan(250)
  expect(duration).toBeLessThan(450)
})

it('never overshoots when critically damped', () => {
  const { points } = spring({ stiffness: 400, damping: 40 })
  expect(Math.max(...points)).toBeLessThanOrEqual(1)
})
