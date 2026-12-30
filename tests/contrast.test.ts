import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { accentGrounds, accentVars, contrast, readable } from '@/lib/accent'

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
  const grounds = ['desk', 'surface', 'panel', 'surface-list', 'surface-form']
  // The soft look comes from hue and layers: body text keeps at least 10:1, not the 12:1 of the look before.
  const floors = { fg: 10, muted: 7, faint: 4.5 }
  for (const [text, floor] of Object.entries(floors))
    for (const ground of grounds)
      it(`--${text} on --${ground} is at least ${floor}:1`, () => {
        expect(contrast(c(text), c(ground))).toBeGreaterThanOrEqual(floor)
      })
  it('a picked accent of any lightness reads on every ground, and so does what is written on it', () => {
    const ground = accentGrounds[_theme]
    for (const picked of ['#000000', '#ffffff', '#102a1c', '#ffe066', '#4f7a68', '#ff0000', '#0000ff']) {
      const shown = readable(picked, ground)
      for (const name of [...grounds, 'raised']) expect(contrast(shown, c(name))).toBeGreaterThanOrEqual(4.5)
      expect(contrast(shown, accentVars(shown)['--accent-fg'])).toBeGreaterThanOrEqual(4.5)
    }
  })
  // --selected is 20% accent over --surface (and drawn over --panel in the sidebar): secondary text must still read.
  const accent = c('accent')
  for (const ground of ['surface', 'panel'])
    it(`--faint and --muted keep 4.5:1 on the selected tint over --${ground}`, () => {
      const tint = mix(accent, c(ground), 0.2)
      expect(contrast(c('faint'), tint)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c('muted'), tint)).toBeGreaterThanOrEqual(4.5)
    })
})

/** `--name: light-dark(#rrggbbaa, #rrggbbaa)` → the colour and how much of it there is, per theme. */
function glass(name: string, i: number) {
  const m = new RegExp(`--${name}: light-dark\\((#[0-9a-f]{8}), (#[0-9a-f]{8})\\)`, 'i').exec(root)
  if (!m) throw new Error(`--${name} is not a light-dark() pair of colours with alpha`)
  const hex = m[i + 1]!
  return { colour: hex.slice(0, 7), share: parseInt(hex.slice(7), 16) / 255 }
}

describe.each([
  ['light', 0, '#000000'],
  ['dark', 1, '#ffffff'],
] as const)('glass contrast, %s theme', (_theme, i, worst) => {
  const reads = (name: string, behind: string) => {
    const { colour, share } = glass(name, i)
    const ground = mix(colour, behind, share)
    expect(contrast(pair('fg')[i], ground)).toBeGreaterThanOrEqual(7)
    expect(contrast(pair('muted')[i], ground)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(pair('faint')[i], ground)).toBeGreaterThanOrEqual(4.5)
  }
  // What floats lies over anything: black under the light glass, white under the dark.
  it('text on --glass-float reads over anything', () => reads('glass-float', worst))
  // The bars lie over the board alone: at most two of its accent lights, one over the other (.scene).
  it('text on --glass-thin reads over the lights of the board', () => {
    const light = i ? 0.14 : 0.16
    const once = mix(pair('accent')[i], pair('desk')[i], light)
    reads('glass-thin', mix(pair('accent')[i], once, light))
  })
})
