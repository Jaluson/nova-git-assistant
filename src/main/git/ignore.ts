import { lstat, readFile } from 'node:fs/promises'
import { ignoreRule } from '../../shared/ignoreRule'
import type { RepoCtx } from './context'
import { fileIn, replaceFile } from './files'
import { checkPath } from './shared'

// Adding rules for untracked files to the .gitignore at the top of the working tree.

export async function ignore(ctx: RepoCtx, files: string[], what: 'file' | 'extension' | 'folder'): Promise<string> {
  const untracked = new Set((await ctx.state()).changes.filter((c) => c.x === '?').map((c) => c.path))
  const rules = new Set<string>()
  for (const file of files) {
    checkPath(file)
    if (/[\r\n]/.test(file)) throw new Error('文件名含有换行符，无法写入 .gitignore')
    if (!untracked.has(file)) throw new Error('只有未跟踪的文件可以忽略，请刷新')
    const rule = ignoreRule(file, what)
    if (!rule) throw new Error('这个文件没有可以忽略的扩展名或文件夹')
    rules.add(rule)
  }
  const target = await fileIn(ctx.cwd, '.gitignore')
  const exists = await lstat(target).catch(() => undefined)
  if (exists && !exists.isFile()) throw new Error('目标不是普通文件')
  // Appended as bytes, so whatever encoding the rest of the file has stays as it is.
  const old = exists ? await readFile(target) : Buffer.alloc(0)
  const text = old.toString('latin1')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const present = new Set(text.split(/\r?\n/))
  const added = [...rules].filter((r) => !present.has(Buffer.from(r).toString('latin1')))
  if (added.length)
    await replaceFile(target, Buffer.concat([old, Buffer.from((text && !text.endsWith('\n') ? eol : '') + added.map((r) => r + eol).join(''))]))
  return ''
}
