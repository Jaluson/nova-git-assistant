import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { EASE, EASE_IN, MOTION } from '@/motion/timing'
import { liquid } from '@/motion/indicator'
import { ELASTIC, ELASTIC_EASE, springAt } from '@/motion/spring'

const css = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1].trim()

it('keeps to its fixed set of durations', () => {
  expect(MOTION).toEqual({ press: 100, fast: 180, base: 300, spring: 480, elastic: 560, page: 420, leave: 200, view: 560, settle: 420, modal: 300, open: 460, shut: 360, grow: 420, fold: 320, exit: 240 })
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

it('has an elastic spring that goes a little past and is at rest when its time is up', () => {
  const past = -Math.min(...Array.from({ length: 420 }, (_, i) => springAt(1, 0, i / 1000, ELASTIC).x))
  expect(past).toBeGreaterThan(0.03)
  expect(past).toBeLessThan(0.07)
  expect(Math.abs(springAt(1, 0, MOTION.elastic / 1000, ELASTIC).x)).toBeLessThan(0.01)
  expect(token('ease-elastic')).toBe(ELASTIC_EASE)
})

it('draws a moving ground out behind it, and gives it its own shape at rest', () => {
  expect(liquid(10, 20, 1, 100, 30)).toBe('translate(10.00px, 20.00px) scale(1.0000, 1.0000)')
  // Going right, the back stays behind: the left end moves out, and by no more than a drop would.
  expect(liquid(10, 20, 1, 100, 30, 400, 0)).toBe('translate(-2.00px, 20.00px) scale(1.1200, 0.9200)')
  expect(liquid(10, 20, 1, 100, 30, -100_000, 0)).toBe('translate(10.00px, 20.00px) scale(1.2400, 0.8667)')
  expect(liquid(10, 20, 1, 100, 30, 0, 400)).toBe('translate(11.80px, 14.00px) scale(0.9640, 1.4000)')
})
