import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contrast } from '@/lib/accent'

/**
 * Text colours of the design tokens keep their contrast on every surface they sit on, in both themes.
 * The values are read from tokens.css, so a palette edit that drops below the floor fails here.
 */
const css = readFileSync(new URL('../src/renderer/src/styles/tokens.css', import.meta.url), 'utf8')
const root = css.slice(0, css.indexOf(':root[data-accent'))

/** `--name: light-dark(#a, #b)` → the two hex colours. */
function pair(name: string): [string, string] {
  const m = new RegExp(`--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`, 'i').exec(root)
  if (!m) throw new Error(`--${name} is not a light-dark() pair of hex colours`)
  return [m[1], m[2]]
}
/** Blends `fg` over `bg` at `share` (0..1), as color-mix(in srgb) does. */
function mix(fg: string, bg: string, share: number) {
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  return (
    '#' +
    [0, 1, 2].map((i) => Math.round(part(fg, i) * share + part(bg, i) * (1 - share)).toString(16).padStart(2, '0')).join('')
  )
}

describe.each([
  ['light', 0],
  ['dark', 1],
] as const)('token contrast, %s theme', (_theme, i) => {
  const c = (name: string) => pair(name)[i]
  const grounds = ['desk', 'surface', 'panel']
  // The soft look comes from hue and layers: body text keeps at least 10:1, not the 12:1 of the look before.
  const floors = { fg: 10, muted: 7, faint: 4.5 }
  for (const [text, floor] of Object.entries(floors))
    for (const ground of grounds)
      it(`--${text} on --${ground} is at least ${floor}:1`, () => {
        expect(contrast(c(text), c(ground))).toBeGreaterThanOrEqual(floor)
      })
  // --selected is 16% accent over --surface (and drawn over --panel in the sidebar): secondary text must still read.
  const accent = c('accent')
  for (const ground of ['surface', 'panel'])
    it(`--faint and --muted keep 4.5:1 on the selected tint over --${ground}`, () => {
      const tint = mix(accent, c(ground), 0.16)
      expect(contrast(c('faint'), tint)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c('muted'), tint)).toBeGreaterThanOrEqual(4.5)
    })
})
