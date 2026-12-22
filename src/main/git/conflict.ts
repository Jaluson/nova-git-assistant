import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Conflict, ConflictSegment, ConflictSides, Status } from '../../shared/ipc'
import type { RepoCtx } from './context'
import { copyIndex, fileIn, replaceFile, withTemp } from './files'
import { snapshot, type Stages } from './trash'
import { FROM_STDIN, checkPath, lines, pathInput, records } from './shared'

// Reading a conflicted file block by block, saving its resolution, and naming the two sides.

/** Larger files are resolved as a whole; the page would draw too much. */
const LIMIT = 2 * 1024 * 1024

/** The unmerged index entries of these files. */
export async function stagesOf(ctx: RepoCtx, paths: string[]): Promise<Map<string, Stages>> {
  const wanted = new Set(paths)
  const found = new Map<string, Stages>()
  for (const entry of records(await ctx.git(['ls-files', '-u', '-z']))) {
    const tab = entry.indexOf('\t')
    const [mode, oid, stage] = entry.slice(0, tab).split(' ')
    const path = entry.slice(tab + 1)
    if (!wanted.has(path)) continue
    const stages = found.get(path) ?? {}
    stages[stage === '1' ? 'base' : stage === '2' ? 'ours' : 'theirs'] = { mode, oid }
    found.set(path, stages)
  }
  return found
}

async function workFile(ctx: RepoCtx, path: string): Promise<Buffer | undefined> {
  const file = await fileIn(ctx.cwd, path)
  const info = await lstat(file).catch(() => undefined)
  return info?.isFile() ? readFile(file) : undefined
}

/** Changes when the file or what is being merged changes; a save made from an older reading is refused. */
const fingerprint = (stages: Stages, work: Buffer | undefined) =>
  createHash('sha256')
    .update([stages.base?.oid, stages.ours?.oid, stages.theirs?.oid, work ? 'file' : 'none'].join('\0'))
    .update(work ?? '')
    .digest('hex')

/** The text of a UTF-8 file, its byte order mark kept as the first character; undefined for anything else. */
function decode(data: Buffer): string | undefined {
  if (data.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    return undefined
  }
}

/**
 * Splits `git merge-file --diff3` output into the parts both sides agree on and the conflicts. `size` is the
 * length of the markers, chosen longer than anything in the files, so no line of theirs is taken for one.
 */
export function splitMerge(text: string, size: number): ConflictSegment[] {
  const out: ConflictSegment[] = []
  let same = ''
  let block: { ours: string; base: string; theirs: string } | undefined
  let part: 'ours' | 'base' | 'theirs' = 'ours'
  const marker = (line: string, char: string) => line.startsWith(char.repeat(size))
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (!block && marker(line, '<')) {
      if (same) out.push({ kind: 'same', text: same })
      same = ''
      block = { ours: '', base: '', theirs: '' }
      part = 'ours'
    } else if (block && marker(line, '|')) part = 'base'
    else if (block && marker(line, '=')) part = 'theirs'
    else if (block && marker(line, '>')) {
      out.push({ kind: 'conflict', ...block })
      block = undefined
    } else if (block) block[part] += line
    else same += line
  }
  if (same) out.push({ kind: 'same', text: same })
  return out
}

/** Merge output ends every side with a line break, also where the file has none; this takes the added one off again. */
function trimEnd(segments: ConflictSegment[], texts: { ours: string; base: string; theirs: string }) {
  const last = segments.at(-1)
  if (last?.kind !== 'conflict') return
  for (const side of ['ours', 'base', 'theirs'] as const)
    if (!texts[side].endsWith('\n')) last[side] = last[side].replace(/\r?\n$/, '')
}

/** The file as Git wrote it when the conflict arose, made again in a temporary folder with a copy of the index. */
async function untouched(ctx: RepoCtx, path: string): Promise<Buffer | undefined> {
  return withTemp(async (folder) => {
    const [[gitDir], copy] = await Promise.all([ctx.git(['rev-parse', '--absolute-git-dir']).then(lines), copyIndex(ctx, folder)])
    const tree = join(folder, 'tree')
    await mkdir(dirname(join(tree, path)), { recursive: true })
    // Attributes such as line endings are read from the working tree, so the root ones come along.
    await copyFile(join(ctx.cwd, '.gitattributes'), join(tree, '.gitattributes')).catch(() => undefined)
    await ctx.git([`--git-dir=${gitDir}`, `--work-tree=${tree}`, 'checkout', '--merge', '--', path], {
      env: { GIT_INDEX_FILE: copy },
    })
    return readFile(join(tree, path))
  }).catch(() => undefined)
}
/** Conflicted text without what may differ between two writings of the same conflict: marker labels and line endings. */
const plain = (data: Buffer) => data.toString('latin1').replace(/\r/g, '').replace(/^(<{7,}|\|{7,}|>{7,}) .*$/gm, '$1')

/** Whether the file differs from what Git wrote. Unknown counts as edited: the user is asked rather than overwritten. */
async function edited(ctx: RepoCtx, path: string, work: Buffer): Promise<boolean> {
  const fresh = await untouched(ctx, path)
  return !fresh || plain(fresh) !== plain(work)
}

export async function readConflict(ctx: RepoCtx, path: string): Promise<Conflict> {
  checkPath(path)
  const stages = (await stagesOf(ctx, [path])).get(path)
  if (!stages) throw new Error('这个文件已没有冲突，请刷新')
  const { base, ours, theirs } = stages
  const work = await workFile(ctx, path)
  const head = {
    path,
    fingerprint: fingerprint(stages, work),
    ours: !!ours,
    theirs: !!theirs,
    work: !!work,
  }
  const whole = (reason: string): Conflict => ({ ...head, kind: 'whole', reason })
  if (!ours && !theirs) return whole('两边都删除或移走了这个文件')
  if (!ours || !theirs) return whole('一边修改了这个文件，另一边删除了它')
  for (const stage of [base, ours, theirs]) {
    if (stage?.mode === '120000') return whole('这是符号链接，只能整个选择一方')
    if (stage?.mode === '160000') return whole('这是子模块，只能整个选择一方')
  }
  const attributes = records(await ctx.git(['check-attr', '-z', 'filter', 'working-tree-encoding', '--', path]))
  // Records come as path, attribute, value.
  if ([attributes[2], attributes[5]].some((v) => v && !['unspecified', 'unset'].includes(v)))
    return whole('这个文件由过滤器处理（如 Git LFS），只能整个选择一方')
  const sizes = await Promise.all([base, ours, theirs].map(async (s) => (s ? Number(await ctx.git(['cat-file', '-s', s.oid])) : 0)))
  if (sizes.some((size) => size > LIMIT)) return whole('文件过大，只能整个选择一方')
  // Takes a few commands of its own and never fails, so it runs beside the merge.
  const editing = work ? edited(ctx, path, work) : false
  // As they would be checked out, so line endings match the working tree.
  const versions = await Promise.all(
    [base, ours, theirs].map(async (s) =>
      s ? Buffer.from(await ctx.git(['cat-file', '--filters', `--path=${path}`, s.oid], { binary: true }), 'base64') : Buffer.alloc(0),
    ),
  )
  const [baseText, oursText, theirsText] = versions.map(decode)
  if (baseText === undefined || oursText === undefined || theirsText === undefined)
    return whole('这不是 UTF-8 文本文件，只能整个选择一方')
  const texts = { base: baseText, ours: oursText, theirs: theirsText }
  const longest = Object.values(texts)
    .flatMap((t) => t.match(/^([<|=>])\1{6,}/gm) ?? [])
    .reduce((n, run) => Math.max(n, run.length), 7)
  const size = longest + 8
  const merged = await withTemp(async (folder) => {
    const files = ['ours', 'base', 'theirs'].map((name) => join(folder, name))
    await Promise.all([writeFile(files[0], versions[1]), writeFile(files[1], versions[0]), writeFile(files[2], versions[2])])
    return ctx.git(['merge-file', '-p', '--diff3', `--marker-size=${size}`, ...files], { conflicts: true })
  })
  const segments = splitMerge(merged, size)
  trimEnd(segments, texts)
  const changed = await editing
  const current = changed && work ? decode(work) : undefined
  return {
    ...head,
    kind: 'text',
    segments,
    eol: /\r\n/.test(oursText) ? '\r\n' : '\n',
    edited: changed,
    ...(current !== undefined && { current }),
  }
}

/** Writes the resolved text and stages the file, if nothing about it changed since it was read. */
export async function resolveText(ctx: RepoCtx, c: { path: string; text: string; fingerprint: string }): Promise<string> {
  checkPath(c.path)
  const all = await stagesOf(ctx, [c.path])
  const stages = all.get(c.path)
  if (!stages) throw new Error('这个文件已没有冲突，请刷新')
  const work = await workFile(ctx, c.path)
  if (fingerprint(stages, work) !== c.fingerprint) throw new Error('文件在打开之后又有改动，请重新载入后再保存')
  const data = Buffer.from(c.text, 'utf8')
  // Edits made outside the app are about to be replaced: they are kept like any other discarded change.
  if (work && !work.equals(data) && (await edited(ctx, c.path, work))) await snapshot(ctx, 'resolveText', [c.path], { stages: all })
  await replaceFile(await fileIn(ctx.cwd, c.path, true), data)
  return ctx.write(['add', '--', c.path])
}

/** Takes one side's version of whole files. A side without the file deleted it, so taking it deletes the file. */
export async function resolveSide(ctx: RepoCtx, side: 'ours' | 'theirs', files: string[], lossy = false): Promise<string> {
  const stages = await stagesOf(ctx, files)
  for (const file of files) {
    checkPath(file)
    if (!stages.has(file)) throw new Error('文件状态已变化，请刷新')
  }
  await snapshot(ctx, side === 'ours' ? 'resolveOurs' : 'resolveTheirs', files, { lossy, stages })
  const present = files.filter((f) => stages.get(f)![side])
  const absent = files.filter((f) => !stages.get(f)![side])
  if (present.length) {
    await ctx.git(['checkout', `--${side}`, ...FROM_STDIN], pathInput(present))
    await ctx.git(['add', '-A', ...FROM_STDIN], pathInput(present))
  }
  if (absent.length) await ctx.git(['rm', '-q', '-f', ...FROM_STDIN], pathInput(absent))
  return ''
}

/**
 * What the two sides of the conflicts are called. During a rebase Git's "ours" is the branch being rebased onto and
 * "theirs" the commit of the user's own branch, the reverse of a merge; names keep that from being a guess.
 */
export async function sidesOf(ctx: RepoCtx, { branch: here, operation }: Status): Promise<ConflictSides> {
  const read = async (name: string) => {
    const file = resolve(ctx.cwd, (await ctx.git(['rev-parse', '--git-path', name])).trim())
    return existsSync(file) ? (await readFile(file, 'utf8')).trim().split('\n')[0] : ''
  }
  /** A branch or tag at this commit, else its short hash and subject. */
  const name = async (hash: string) => {
    if (!/^[0-9a-f]{40,64}$/.test(hash)) return ''
    const refs = lines(
      await ctx.git(['for-each-ref', `--points-at=${hash}`, '--format=%(refname:short)', 'refs/heads', 'refs/remotes', 'refs/tags']),
    ).filter((r) => !r.endsWith('/HEAD'))
    return refs[0] ?? (await commit(hash))
  }
  const commit = async (hash: string) =>
    /^[0-9a-f]{40,64}$/.test(hash) ? (await ctx.write(['log', '-1', '--format=%h %s', hash, '--'])).slice(0, 80) : ''
  if (operation === 'merge') return { ours: here, theirs: await name(await read('MERGE_HEAD')) }
  if (operation === 'cherry-pick') return { ours: here, theirs: await commit(await read('CHERRY_PICK_HEAD')) }
  if (operation === 'revert') return { ours: here, theirs: await commit(await read('REVERT_HEAD')), kind: 'revert' }
  if (operation === 'rebase') {
    const [[merge, mergeName], [apply, applyName]] = await Promise.all(
      ['rebase-merge', 'rebase-apply'].map((folder) => Promise.all([read(folder + '/onto'), read(folder + '/head-name')])),
    )
    const [onto, branch] = merge ? [merge, mergeName] : [apply, applyName]
    return {
      ours: await name(onto),
      theirs: branch.replace(/^refs\/heads\//, '') || (await commit(await read('REBASE_HEAD'))),
      kind: 'rebase',
    }
  }
  return { ours: here, theirs: '', kind: 'stash' }
}
