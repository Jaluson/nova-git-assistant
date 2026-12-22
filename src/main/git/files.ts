import { randomBytes } from 'node:crypto'
import { chmod, copyFile, lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { RepoCtx } from './context'
import { checkPath, lines } from './shared'

// Direct access to files of the working tree, for the few things Git has no command for.

/**
 * The absolute path of a repository file, refusing one whose folder leads outside the working tree (a linked
 * folder). Folders that do not exist are only made with `create`.
 */
export async function fileIn(cwd: string, path: string, create = false): Promise<string> {
  checkPath(path)
  const root = await realpath(cwd)
  const folder = dirname(join(root, path))
  // The nearest folder that exists decides: everything below it is made by us, so it cannot be a link.
  let existing = folder
  while (existing !== root && !(await lstat(existing).catch(() => undefined))) existing = dirname(existing)
  const from = relative(root, await realpath(existing))
  if (from.startsWith('..') || isAbsolute(from)) throw new Error('文件不在仓库目录里')
  if (create) await mkdir(folder, { recursive: true })
  return join(root, path)
}

/** Replaces a file through a temporary one beside it, so a crash leaves either the old or the new content. */
export async function replaceFile(file: string, data: Buffer): Promise<void> {
  const old = await lstat(file).catch(() => undefined)
  if (old && !old.isFile()) throw new Error('目标不是普通文件')
  const temp = join(dirname(file), `.${basename(file).slice(0, 100)}.nova-${randomBytes(6).toString('hex')}`)
  try {
    await writeFile(temp, data, { flag: 'wx' })
    if (old) await chmod(temp, old.mode)
    await rename(temp, file)
  } catch (e) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw e
  }
}

/** Copies the index into `folder`, for commands that must not touch the real one (GIT_INDEX_FILE). Returns its path. */
export async function copyIndex(ctx: RepoCtx, folder: string): Promise<string> {
  const [index] = lines(await ctx.git(['rev-parse', '--git-path', 'index']))
  const copy = join(folder, 'index')
  await copyFile(resolve(ctx.cwd, index), copy)
  return copy
}

/** Runs `fn` with a folder of its own in the system's temporary folder, removed afterwards. */
export async function withTemp<T>(fn: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), 'nova-git-'))
  try {
    return await fn(folder)
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}
