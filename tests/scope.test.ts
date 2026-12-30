import { existsSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'
// @ts-expect-error -- plain script without types
import { casesFor, E2E, MANUAL, READERS, RULES, select } from './scope.mjs'

type Case = { name: string; script: string }
type Rule = [RegExp, 'all' | { unit?: string[]; e2e?: string[] }]
const rules = RULES as Rule[]
const cases = E2E as Case[]
const files = (dir: string) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((f) => `${dir}/${f.replaceAll('\\', '/')}`)

test('every end-to-end script is run by a case, or is listed as manual', () => {
  const scripts = files('tests').filter((f) => /^tests\/e2e[\w-]*\.mjs$/.test(f))
  const known = new Set([...cases.map((c) => c.script), ...(MANUAL as string[])])
  expect(scripts.filter((s) => !known.has(s))).toEqual([])
  expect([...known].filter((s) => !existsSync(s))).toEqual([])
  expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length)
})

test('every test and case a rule names exists', () => {
  const named = rules.flatMap(([, r]) => (r === 'all' ? [] : [r]))
  const unit = [...named.flatMap((r) => r.unit ?? []), ...(READERS as [RegExp, string[]][]).flatMap(([, t]) => t)]
  expect(unit.filter((f) => !existsSync(f))).toEqual([])
  expect(named.flatMap((r) => r.e2e ?? []).filter((n) => !(casesFor(n) as Case[]).length)).toEqual([])
})

test('every source file has a rule, and every rule still matches one', () => {
  const sources = files('src').filter((f) => /\.\w+$/.test(f))
  expect(sources.filter((f) => !rules.some(([p]) => p.test(f)))).toEqual([])
  const own = rules.filter(([p]) => p.source.startsWith('^src'))
  expect(own.filter(([p]) => !sources.some((f) => p.test(f))).map(([p]) => p.source)).toEqual([])
})

test('a change picks its own tests, and one with unknown reach picks all', () => {
  expect(select(['src/main/git/trash.ts'])).toEqual({ unit: ['tests/i18n-coverage.test.ts', 'tests/trash'], e2e: ['recover'] })
  expect(select(['docs/note.md'])).toEqual({ unit: [], e2e: [] })
  expect(select(['package.json'])).toEqual({ unit: 'all', e2e: 'all' })
})
