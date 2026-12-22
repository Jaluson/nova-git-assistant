import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { EASE, EASE_IN, MOTION } from '../src/renderer/src/motion'

const css = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1].trim()

it('keeps every duration between 120 and 200 ms', () => {
  for (const [name, ms] of Object.entries(MOTION)) {
    expect(ms, name).toBeGreaterThanOrEqual(120)
    expect(ms, name).toBeLessThanOrEqual(200)
  }
})

it('uses the same values in script and in CSS', () => {
  expect(token('ease')).toBe(EASE)
  expect(token('ease-in')).toBe(EASE_IN)
  for (const name of ['fast', 'base', 'tab', 'modal', 'page', 'sidebar', 'slow', 'focus', 'exit'] as const)
    expect(token('dur-' + name), name).toBe(MOTION[name] + 'ms')
})

it('has no easing that overshoots', () => {
  for (const easing of [EASE, EASE_IN]) {
    const [, y1, , y2] = easing.match(/[\d.]+/g)!.map(Number)
    expect(Math.max(y1, y2)).toBeLessThanOrEqual(1)
    expect(Math.min(y1, y2)).toBeGreaterThanOrEqual(0)
  }
})
