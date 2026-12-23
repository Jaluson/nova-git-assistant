import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { EASE, EASE_IN, MOTION } from '@/motion/timing'
import { springAt } from '@/motion/spring'

const css = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1].trim()

it('keeps to the durations agreed in docs/upgrade-plan.md, section 6', () => {
  expect(MOTION).toEqual({ press: 100, fast: 140, base: 200, spring: 340, page: 280, modal: 280, open: 300, shut: 220, exit: 160 })
})

it('uses the same values in script and in CSS', () => {
  expect(token('ease')).toBe(EASE)
  expect(token('ease-in')).toBe(EASE_IN)
  for (const [name, ms] of Object.entries(MOTION)) expect(token('dur-' + name), name).toBe(ms + 'ms')
})

it('has no easing that overshoots', () => {
  for (const easing of [EASE, EASE_IN]) {
    const [, y1, , y2] = easing.match(/[\d.]+/g)!.map(Number)
    expect(Math.max(y1, y2)).toBeLessThanOrEqual(1)
    expect(Math.min(y1, y2)).toBeGreaterThanOrEqual(0)
  }
})

it('has a spring that is at rest when its time is up and barely overshoots', () => {
  expect(Math.abs(springAt(1, 0, MOTION.spring / 1000).x)).toBeLessThan(0.01)
  const path = Array.from({ length: 100 }, (_, i) => springAt(1, 0, i / 200).x)
  expect(Math.min(...path)).toBeGreaterThan(-0.005)
})

it('has a spring that goes on from the place and speed it had', () => {
  const at = springAt(100, 0, 0.05)
  const next = springAt(at.x, at.v, 0.0001)
  expect(next.x).toBeCloseTo(at.x, 0)
  expect(next.v / at.v).toBeCloseTo(1, 1)
})
