import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

/**
 * AGENTS.md: no item is marked with a coloured bar on its left. Neutral dividers and tree lines (`--line…`) are not
 * markers. A bar drawn with a pseudo-element is not seen here and is left to review.
 */
const ROOT = 'src/renderer/src'
const BARS = [
  /(?:border-(?:left|inline-start)(?:-color)?|border(?:Left|InlineStart)(?:Color)?)\s*:(?!\s*(?:none\b|0\b))(?![^;}\n]*var\(--line)[^;}\n]+/g,
  /(?:box-shadow|boxShadow)\s*:[^;}]*\binset\s+(?:[1-9]|0?\.)[\d.]*(?:px|em|rem)\s+0(?![\d.])[^;}\n]*/g,
]

test('no item is marked with a coloured bar on its left', () => {
  const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(css|tsx?)$/.test(f))
  const found = files.flatMap((f) => {
    const text = readFileSync(join(ROOT, f), 'utf8')
    return BARS.flatMap((bar) => [...text.matchAll(bar)].map((m) => `${f}: ${m[0]}`))
  })
  expect(found).toEqual([])
})
