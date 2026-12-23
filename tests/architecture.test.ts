import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

/**
 * The rules of docs/architecture.md, checked on every import of the renderer. A file depends only on its own layer or
 * a lower one; a folder of `ui/` or `features/` is used through its index.ts; features do not know each other.
 */
const ROOT = 'src/renderer/src'
/** Low to high. Folders with the same number may use each other. */
const LAYERS: Record<string, number> = { assets: 0, lib: 0, styles: 0, motion: 1, icons: 1, art: 1, ui: 2, git: 3, features: 4, app: 5 }
/** The one feature others may use: every view that shows a change shows it with the same diff. */
const SHARED_FEATURES = ['features/diff']
/** Files still outside the layers. This list may only get shorter, and is empty once the upgrade is done. */
const NOT_MOVED: string[] = []

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(posix.join(dir, f)) : [posix.join(dir, f)]))
const files = walk(ROOT)
  .map((f) => f.slice(ROOT.length + 1))
  .filter((f) => /\.tsx?$/.test(f) && !NOT_MOVED.includes(f))
const known = new Set(files)
const text = new Map(files.map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]))
const layer = (f: string) => LAYERS[f.split('/')[0]]
/** The folder that is one unit with a public index.ts, for files in ui/X/ and features/X/. */
const unit = (f: string) => /^(?:ui|features)\/[^/]+(?=\/)/.exec(f)?.[0]

type Use = { from: string; spec: string; to: string; types: boolean }
const uses: Use[] = files.flatMap((from) => {
  const source = ts.createSourceFile(from, text.get(from)!, ts.ScriptTarget.Latest, true)
  const found: Use[] = []
  const add = (spec: string, types: boolean) => {
    const path = spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? posix.join(posix.dirname(from), spec) : undefined
    if (path === undefined) return
    const to = [path, path + '.ts', path + '.tsx', path + '/index.ts'].find((p) => known.has(p)) ?? path
    found.push({ from, spec, to, types })
  }
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const names = ts.isImportDeclaration(n) ? n.importClause?.namedBindings : n.exportClause
      const each = names && (ts.isNamedImports(names) || ts.isNamedExports(names)) ? names.elements : undefined
      const whole = ts.isImportDeclaration(n) ? !!n.importClause?.isTypeOnly : n.isTypeOnly
      const only = !!each?.length && each.every((e) => e.isTypeOnly) && !(ts.isImportDeclaration(n) && n.importClause?.name)
      add(n.moduleSpecifier.text, whole || only)
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(n.arguments[0]))
      add(n.arguments[0].text, false)
    else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal))
      add(n.argument.literal.text, true)
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
})
const show = (list: Use[]) => list.map((u) => `${u.from} -> ${u.spec}`)

test('reads the imports it judges', () => {
  expect(files.length).toBeGreaterThan(100)
  expect(uses.length).toBeGreaterThan(300)
})

test('every file is in a layer', () => {
  expect(files.filter((f) => layer(f) === undefined)).toEqual([])
})

test('imports never point to a higher layer', () => {
  expect(show(uses.filter((u) => layer(u.to) === undefined || layer(u.to) > layer(u.from)))).toEqual([])
})

test('features do not use each other', () => {
  const across = uses.filter((u) => {
    const [a, b] = [unit(u.from), unit(u.to)]
    return a?.startsWith('features/') && b?.startsWith('features/') && a !== b && !SHARED_FEATURES.includes(b)
  })
  expect(show(across)).toEqual([])
})

test('a component or feature is used through its index', () => {
  const inside = uses.filter((u) => unit(u.to) && unit(u.to) !== unit(u.from) && u.to !== unit(u.to) + '/index.ts')
  expect(show(inside)).toEqual([])
})

test('shared code is imported by its alias', () => {
  expect(files.filter((f) => /from '(?:\.\.\/)+shared\//.test(text.get(f)!))).toEqual([])
})

test('only app, features and git reach the main process', () => {
  expect(files.filter((f) => layer(f) < LAYERS.git && /window\.nova|\bnova\.run\(/.test(text.get(f)!))).toEqual([])
})

test('no import cycles', () => {
  const next = new Map(files.map((f) => [f, uses.filter((u) => u.from === f && !u.types && known.has(u.to)).map((u) => u.to)]))
  const cycles: string[] = []
  const done = new Set<string>()
  const visit = (f: string, path: string[]) => {
    if (path.includes(f)) return void cycles.push([...path.slice(path.indexOf(f)), f].join(' -> '))
    if (done.has(f)) return
    for (const to of next.get(f)!) visit(to, [...path, f])
    done.add(f)
  }
  for (const f of files) visit(f, [])
  expect(cycles).toEqual([])
})

test('the order of the style layers is set before any component joins one', () => {
  expect(/^import .*$/m.exec(text.get('app/main.tsx')!)![0]).toBe("import '@/styles/index.css'")
})
test('hints are ours: no system tooltips', () => {
  const titled = /<[a-z][\w-]*(?:\s+(?:[\w-]+(?:=(?:"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\}))?|\{\.\.\.(?:[^{}]|\{[^{}]*\})*\}))*?\s+title=/
  expect(files.filter((f) => f.endsWith('.tsx') && titled.test(text.get(f)!))).toEqual([])
})
