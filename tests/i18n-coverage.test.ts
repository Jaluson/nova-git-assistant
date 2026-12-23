import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, test } from 'vitest'
import { en } from '../src/shared/i18n-en'
import { localize } from '../src/shared/i18n'

// English only: any Chinese left in the output is an untranslated text.
const englishOnly = { primaryLang: 'en', secondaryLang: 'off' } as const
const CJK = /[\u4e00-\u9fff]/

// Messages built at run time from several parts, in the form they reach the renderer.
const composed: [string, Record<string, string | number> | undefined][] = [
  ['找不到 xyz', undefined],
  ['切换到 feature/x 前自动储藏（来自 main）', undefined],
  ['没有删除任何分支：a（不是本地分支）、b（已在工作树中检出）', undefined],
  ['已删除 2 个分支；未删除：c（未合并到当前分支，Git 拒绝删除）', undefined],
  ['已删除 1 个分支', undefined],
  ['src/a.ts（第 3 块）', undefined],
  ['C:\\repo\n\n这会在 Git 的全局配置中加入 safe.directory。只在确认仓库来源可信时这样做：Git 会执行仓库里的钩子和过滤器。', undefined],
  ['src/a.ts\n提交内的更改会保留在暂存区。', undefined],
  ['feature/x\n其他人将无法再从远程获取这个分支。若它在你上次 Fetch 之后有新提交，Git 会拒绝删除。', undefined],
  ['添加 C:/x 失败', undefined],
  ['以下分支已合并到 main，将用安全的 -d 删除（未合并的不会被删）：\nfeat-a、feat-b', undefined],
  ['分离 HEAD · main', undefined],
  ['分支：（分离 HEAD）', undefined],
  ['origin/feat → origin/feat（3 个提交）', undefined],
  ['origin/feat → origin/feat（3 个提交，落后 1）', undefined],
  ['名称不能包含 : ~ ^ ? * [ \\', undefined],
  ['配置不可读，原文件已备份到 C:/x/nova.json.bak。', undefined],
  ['自动 合并：成功 2 个，失败 1 个', undefined],
  ['批量 推送：成功 2 个，跳过 1 个', undefined],
]

test('composed messages leave no Chinese in English mode', () => {
  for (const [text] of composed) {
    const { primary } = localize(text, englishOnly)
    expect(primary, text).not.toMatch(CJK)
  }
})

test('template messages with values leave no Chinese in English mode', () => {
  const cases: [string, Record<string, string | number>][] = [
    ['分离 HEAD · {branch}', { branch: 'main' }],
    ['{branch} → {upstream}（{ahead} 个提交，落后 {behind}）', { branch: 'a', upstream: 'b', ahead: 3, behind: 1 }],
    ['自动 {op}：成功 {ok} 个，失败 {bad} 个', { op: '合并', ok: 2, bad: 1 }],
    ['批量 {op}：成功 {ok} 个，跳过 {skipped} 个', { op: '推送', ok: 2, skipped: 1 }],
    ['添加 {path} 失败', { path: 'C:/x' }],
  ]
  for (const [template, vars] of cases) {
    const { primary } = localize(template, englishOnly, vars)
    expect(primary, template).not.toMatch(CJK)
  }
})

// Source scan: every Chinese string literal must have a dictionary entry. A literal is compared with its
// `{name}` and `${expr}` placeholders collapsed, since the dictionary keys use named placeholders.
// These files build a text in a way the scan cannot follow; each is covered by the samples above instead.
const SCAN_EXEMPT = new Set([
  'src/renderer/src/app/hooks/useBatch.ts', // batchText fills ${mode} with 自动 or 批量, both in the dictionary
  'src/shared/names.ts', // a backslash escape in the source, equal to one backslash at run time
  'src/shared/batch.ts', // a nested template for the optional "落后" part
])
const norm = (s: string) => s.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '{}').replace(/\{\w+\}/g, '{}').trim()
const keys = new Set(Object.keys(en).map(norm))
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(p) && !/i18n-en\.ts$|[\\/]shared[\\/]en[\\/]/.test(p)) out.push(p)
  }
  return out
}

test('every Chinese string in the source has a dictionary entry', () => {
  const missing: string[] = []
  for (const file of walk('src')) {
    const rel = relative('.', file).replace(/\\/g, '/')
    if (SCAN_EXEMPT.has(rel)) continue
    const src = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
    // Comment lines are not UI text.
    const code = src
      .split('\n')
      .map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l))
      .join('\n')
    for (const re of [/`((?:[^`\\]|\\.)*)`/g, /'((?:[^'\\\n]|\\.)*)'/g, /"((?:[^"\\\n]|\\.)*)"/g, />([^<>{}\n`'"]*)</g]) {
      for (const m of code.matchAll(re)) {
        if (!CJK.test(m[1]!)) continue
        for (const piece of norm(m[1]!.replace(/\\n/g, '\n')).split('\n')) {
          const p = piece.trim()
          if (CJK.test(p) && !keys.has(p)) missing.push(`${rel}: ${p}`)
        }
      }
    }
  }
  expect(missing).toEqual([])
})

// A placeholder is cut off at the field's width, so it shows the main language only (useTxPrimary); the aria-label keeps both.
test('no input placeholder uses the two-language translator', () => {
  const bilingual: string[] = []
  for (const file of walk('src/renderer')) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/placeholder=\{[^}]*?\bt\(/g)) bilingual.push(`${relative('.', file)}: ${m[0]}`)
  }
  expect(bilingual).toEqual([])
})
