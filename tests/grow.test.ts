import { expect, test } from 'vitest'
import { placeGrown } from '@/ui/Grow/place'

const view = { width: 1000, height: 700 }
const button = (left: number, top: number) => ({ left, top, width: 30, height: 30 })

test('a surface grows rightwards and downwards, with the control inside its corner', () => {
  const p = placeGrown(button(100, 40), { width: 240, height: 200 }, view)
  expect(p).toMatchObject({ leftward: false, up: false, x: 94, y: 34, insetX: 6, insetY: 6 })
  expect(p.maxHeight).toBe(700 - 4 - 34)
})

test('at the right edge it grows leftwards, anchored by its right side', () => {
  const p = placeGrown(button(940, 40), { width: 240, height: 200 }, view)
  // The right edge of the surface is 6px beyond that of the button.
  expect(p).toMatchObject({ leftward: true, x: 1000 - 976, insetX: 6 })
})

test('at the bottom it grows upwards, anchored by its lower side', () => {
  const p = placeGrown(button(100, 650), { width: 240, height: 200 }, view)
  expect(p).toMatchObject({ up: true, y: 700 - 686, insetY: 6 })
})

test('with room on neither side it takes the larger one and no more than that', () => {
  const p = placeGrown(button(100, 300), { width: 240, height: 900 }, view)
  expect(p.up).toBe(false)
  expect(p.maxHeight).toBe(700 - 4 - 294)
  const low = placeGrown(button(100, 500), { width: 240, height: 900 }, view)
  expect(low.up).toBe(true)
  expect(low.maxHeight).toBe(536 - 4)
})

test('a control near the edge of the window has less room around it inside the surface', () => {
  expect(placeGrown(button(100, 8), { width: 240, height: 200 }, view)).toMatchObject({ y: 4, insetY: 4 })
  expect(placeGrown(button(2, 40), { width: 240, height: 200 }, view)).toMatchObject({ x: 4, insetX: 0 })
})

test('a surface that asks to grow leftwards does so where it fits', () => {
  const wide = placeGrown(button(600, 40), { width: 240, height: 200 }, view, true)
  expect(wide).toMatchObject({ leftward: true, x: 1000 - 636 })
  expect(placeGrown(button(20, 40), { width: 240, height: 200 }, view, true).leftward).toBe(false)
})
