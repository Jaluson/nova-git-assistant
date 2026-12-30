import { existsSync } from 'node:fs'
import { copyFile, lstat, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import {
  command,
  type Command,
  type Status,
  type TagInfo,
  type RemoteTag,
  type MarkedCommit, MergeCandidates,
  type Worktree,
  type Output,
} from '../../shared/ipc'
import { buildPatch } from '../../shared/patch'
import { upstreamRemote } from '../../shared/repos'
import { run, redact, type Options } from './runner'
import type { RepoCtx } from './context'
import * as query from './query'
import * as rewrite from './rewrite'
import { predict } from './predict'
import * as undo from './undo'
import * as trash from './trash'
import { ignore } from './ignore'
import { beats, insights, recentAuthors } from './insights'
import { copyIndex, withTemp } from './files'
import { readConflict, resolveSide, resolveText, sidesOf } from './conflict'
import { pushTo } from './pushTo'
import { COMMIT_FORMAT, FROM_STDIN, appliedIn, branchName, checkName, checkPath, each, lines, parseCommits, parseDetailFiles, parseNumstat, pathInput, records } from './shared'
export { parseDetailFiles, parseNumstat } from './shared'
export { redact }

const network = { progress: true }

/** Staged changes as `staged` reads them. */
export type Staged = { files: string; diff: string; subjects: string[] }
/** Files whose content is never sent to an AI provider: secrets, and lock files nobody writes by hand. */
const UNSENT = [
  '.env*',
  '*.env',
  '*.pem',
  '*.key',
  '*.pfx',
  '*.p12',
  '*.p8',
  '*.ppk',
  '*.jks',
  '*.keystore',
  '*.kdbx',
  'id_rsa*',
  'id_ed25519*',
  'id_ecdsa*',
  'id_dsa*',
  // Tool and cloud sign-ins. Source files that merely deal with secrets (secrets.ts) are still sent.
  '.npmrc',
  '.netrc',
  '.pypirc',
  '.git-credentials',
  'credentials',
  'credentials.json',
  'credentials.y*ml',
  'secrets.json',
  'secrets.y*ml',
  'secrets.toml',
  'service-account*.json',
  '*.tfvars',
  '*.tfstate*',
  '*.lock',
  'package-lock.json',
  'pnpm-lock.yaml',
  'go.sum',
]
const unsentName = new RegExp(`^(?:${UNSENT.map((name) => name.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')).join('|')})$`, 'i')
/** Whether a file is one of those, by its name. */
export const unsent = (path: string) => unsentName.test(path.slice(path.lastIndexOf('/') + 1))

export { upstreamRemote }
/** Largest file shown as an image preview. */
const previewLimit = 8 * 1024 * 1024

/**
 * The local branch to use for a remote branch such as "origin/feature/x": the local branch that
 * tracks it, `undefined` when there is none and the name is free, or `false` when a local branch
 * of the same name tracks something else (Git would refuse to create it).
 */
export function trackingBranch(
  branches: readonly { name: string; remote: boolean; upstream: string }[],
  remoteBranch: string,
  remotes: string[],
): string | false | undefined {
  const locals = branches.filter((b) => !b.remote)
  const tracking = locals.find((b) => b.upstream === remoteBranch)
  if (tracking) return tracking.name
  const owner = upstreamRemote(remoteBranch, remotes)
  const short = remoteBranch.startsWith(owner + '/') ? remoteBranch.slice(owner.length + 1) : remoteBranch
  return locals.some((b) => b.name === short) ? false : undefined
}
/** Parses `%(upstream:track,nobracket)` ("ahead 2, behind 1", "gone" or ""). */
export function parseTrack(track: string) {
  return {
    ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
  }
}


/**
 * Parses `git worktree list --porcelain` (fields end with NUL under -z, otherwise with a newline;
 * an empty field ends a record). `cwd` marks the worktree the list was read in.
 */
export function parseWorktrees(text: string, cwd: string, nul = true): Worktree[] {
  const list: Worktree[] = []
  let w: Worktree | undefined
  for (const raw of text.split(nul ? '\0' : '\n')) {
    const field = nul ? raw : raw.replace(/\r$/, '')
    if (!field) {
      w = undefined
      continue
    }
    const space = field.indexOf(' ')
    const key = space < 0 ? field : field.slice(0, space)
    const value = space < 0 ? '' : field.slice(space + 1)
    if (key === 'worktree') {
      const path = resolve(value)
      w = { path, head: '', branch: '', detached: false, bare: false, main: !list.length, current: relative(path, cwd) === '' }
      list.push(w)
    } else if (!w) continue
    else if (key === 'HEAD') w.head = value
    else if (key === 'branch') w.branch = value.replace(/^refs\/heads\//, '')
    else if (key === 'detached') w.detached = true
    else if (key === 'bare') w.bare = true
    else if (key === 'locked') w.locked = redact(value) || '已锁定'
    else if (key === 'prunable') w.prunable = redact(value) || '目录已不存在'
  }
  return list
}

/** Where a new worktree may go: an absolute path whose parent exists, missing or empty, outside the repository. */
async function checkWorktreePath(path: string, cwd: string) {
  if (!isAbsolute(path) || /\p{Cc}/u.test(path)) throw new Error('请填写工作树的完整路径')
  const target = resolve(path)
  const inside = relative(await realpath(cwd), target)
  if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('工作树不能放在当前仓库的目录里')
  const parent = await stat(resolve(target, '..')).catch(() => undefined)
  if (!parent?.isDirectory()) throw new Error('上级目录不存在')
  const existing = await stat(target).catch(() => undefined)
  if (existing && (!existing.isDirectory() || (await readdir(target)).length)) throw new Error('目标目录已存在且不为空')
  return target
}

/** The last successful fetch seen, by FETCH_HEAD path. */
const fetchTimes = new Map<string, number>()
/** Raw reads behind the branch, tag, stash, remote and worktree lists of a status. */
type RefReads = [string, string, string, string, string, string, Worktree[]]
/**
 * Those reads, per working tree, for a short while. Status is read on every file save, but refs
 * change far less often: any write the app runs and any change under .git (seen by the watcher)
 * clear the cache, and the time limit covers what the watcher misses.
 */
const refCache = new Map<string, { at: number; generation: number; reads: Promise<RefReads> }>()
let generation = 0
export const REFS_TTL = 20000
/** Forgets them: of one working tree (its watcher saw a change), or of all after a write by the app. */
export function invalidateRefs(cwd?: string) {
  if (cwd) return void refCache.delete(cwd)
  generation++
  refCache.clear()
}

function checkUrl(url: string) {
  const withoutSshUser = url.replace(/^ssh:\/\/[^:@/\s]+@/i, 'ssh://')
  if (/^[-\s]|\p{Cc}|^[\w+.-]+::/u.test(url) || redact(withoutSshUser) !== withoutSshUser) {
    throw new Error('地址无效或含凭据，请使用凭据管理器')
  }
}


function parseStatus(raw: string): Status {
  const status: Status = {
    branch: '',
    detached: false,
    upstream: '',
    ahead: 0,
    behind: 0,
    changes: [],
    branches: [],
    remotes: [],
    stashes: [],
    tags: [],
    worktrees: [],
    speedup: { untrackedCache: false, fsmonitor: false },
    outgoing: [],
    incoming: [],
    operation: '',
    identity: true,
  }
  const entries = records(raw)
  let oid = ''
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const [kind, xy, value, behind] = entry.split(' ', 4)
    if (kind === '#') {
      if (xy === 'branch.oid') oid = value
      if (xy === 'branch.head') status.branch = value
      if (xy === 'branch.upstream') status.upstream = value
      if (xy === 'branch.ab') {
        status.ahead = Number(value)
        status.behind = Math.abs(Number(behind))
      }
    } else if (kind === '?') {
      status.changes.push({ path: entry.slice(2), x: '?', y: '?', conflict: false })
    } else {
      const count = kind === '1' ? 8 : kind === '2' ? 9 : 10
      const path = entry.split(' ').slice(count).join(' ')
      status.changes.push({
        path,
        x: xy[0],
        y: xy[1],
        conflict: kind === 'u',
        ...(kind === '2' && { oldPath: entries[++i] }),
      })
    }
  }
  status.head = oid
  if (status.branch === '(detached)') {
    status.detached = true
    status.branch = oid.slice(0, 7)
  }
  return status
}


/** Writes allowed while files are in conflict: resolving them, discarded changes, and what leaves the index alone. */
const duringConflict = new Set([
  ...['stage', 'resolveOurs', 'resolveTheirs', 'resolveText', 'trashRestore', 'trashClear', 'ignore', 'fetch'],
  // Reads, which change nothing.
  ...['tagInfo', 'remoteTags', 'mergeCandidates', 'unmergedCommits', 'markedCommits', 'branchOnlyCommits'],
])

/** Any answer of `execute`. */
type Answer = Output[keyof Output] | string

const versions = new Map<string, Promise<[number, number]>>()
/** The Git version of a binary as [major, minor], read once per binary. */
function gitVersion(binary: string, git: (args: string[]) => Promise<string>): Promise<[number, number]> {
  let known = versions.get(binary)
  if (!known) {
    known = git(['--version']).then((text) => {
      const [, major = '0', minor = '0'] = /(\d+)\.(\d+)/.exec(text) ?? []
      return [Number(major), Number(minor)] as [number, number]
    })
    known.catch(() => versions.delete(binary))
    versions.set(binary, known)
  }
  return known
}

/** How long (ms) a step of a switch with stash may go on after a cancel before it is stopped. */
export const switchLimits = { grace: 10_000 }

/** Changed tracked files, and what stands untracked where `hash` has a file. */
async function overwritten(git: (args: string[]) => Promise<string>, status: Status, hash: string): Promise<string[]> {
  const changed = status.changes.filter((f) => f.x !== '?').flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path]))
  // In that commit but not in the index: a file of this name on disk is replaced.
  const added = records(await git(['diff-index', '--cached', '--name-only', '--no-renames', '--diff-filter=D', '-z', hash, '--']))
  return [...new Set([...changed, ...added])]
}

export class Git {
  constructor(
    private readonly binary: string,
    private readonly signal: AbortSignal,
    private readonly progress: (line: string) => void,
  ) {}

  private run(cwd: string | undefined, args: string[], options?: Options) {
    return run(this.binary, this.signal, this.progress, cwd, args, options)
  }

  async version(): Promise<string> {
    return (await this.run(undefined, ['--version'])).trim()
  }
  async root(path: string): Promise<string> {
    return resolve((await this.run(path, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, ''))
  }
  /** The Git directories of a working tree: its own and the one its worktrees share. */
  async gitDirs(path: string): Promise<{ own: string; common: string }> {
    const [own, common] = lines(await this.run(path, ['rev-parse', '--git-dir', '--git-common-dir'])).map((l) =>
      l.replace(/\r$/, ''),
    )
    if (!own || !common) throw new Error('无法读取 Git 目录')
    return { own: resolve(path, own), common: resolve(path, common) }
  }
  /** Folders (relative, ending in /) that Git ignores as a whole; at most 5000. */
  async ignoredFolders(path: string): Promise<string[]> {
    const out = await this.run(path, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'])
    return records(out)
      .filter((p) => p.endsWith('/'))
      .slice(0, 5000)
  }
  /** Uncommitted changes and untracked files (ignored ones aside) in a working tree. */
  async dirty(path: string): Promise<number> {
    return records(await this.run(path, ['status', '--porcelain=v1', '-z', '--untracked-files=normal'])).filter(
      (r) => /^[ MADRCUT?!]{2} /.test(r),
    ).length
  }
  /**
   * What a commit would take in, for a message to be written from. Every staged file is named; the content of files
   * that usually hold secrets, and of lock files, is left out. With `amend` the last commit's own changes count too.
   * With nothing staged, committing stages everything first, so everything is read, from a copy of the index.
   */
  async staged(path: string, amend: boolean): Promise<Staged> {
    const staged = await this.indexed(path, amend)
    if (staged.files || amend) return staged
    return withTemp(async (folder) => {
      const [index] = lines(await this.run(path, ['rev-parse', '--git-path', 'index']))
      const env = { GIT_INDEX_FILE: join(folder, 'index') }
      await copyFile(resolve(path, index!), env.GIT_INDEX_FILE).catch((e: NodeJS.ErrnoException) => {
        // A repository where nothing was ever staged has no index yet.
        if (e.code !== 'ENOENT') throw e
      })
      await this.run(path, ['add', '-A'], { env })
      return this.indexed(path, amend, env)
    })
  }
  private async indexed(path: string, amend: boolean, env: Options['env'] = {}): Promise<Staged> {
    const base = amend ? [await this.before(path, 'HEAD')] : []
    const [changes, log] = await Promise.all([
      this.diffOf(path, ['--cached', ...base], env),
      this.run(path, ['log', '-n', '10', '--format=%s', 'HEAD', '--']).catch(() => ''),
    ])
    return { ...changes, subjects: lines(log) }
  }
  /** What `rev` is compared with: its first parent, or the empty tree when it has none and everything in it is new. */
  private async before(path: string, rev: string): Promise<string> {
    const parent = await this.run(path, ['rev-parse', '--verify', `${rev}^`]).catch(async () =>
      this.run(path, ['mktree'], { input: '' }),
    )
    return parent.trim()
  }
  /** The names of all the files a diff touches, and its content without that of the `UNSENT` ones. */
  private async diffOf(path: string, of: string[], env: Options['env'] = {}): Promise<{ files: string; diff: string }> {
    const args = ['diff', '--no-ext-diff', '--no-textconv', '--find-renames', ...of]
    const excluded = UNSENT.map((name) => `:(top,exclude,icase,glob)**/${name}`)
    const [files, diff] = await Promise.all([
      this.run(path, [...args, '--name-status', '--'], { env }),
      // Pathspec magic is off for every other call.
      this.run(path, [...args, '--', ':(top)', ...excluded], { env: { ...env, GIT_LITERAL_PATHSPECS: '0' } }),
    ])
    return { files: files.trim(), diff }
  }
  /** The files and the diff from one tree to another; the same content is left out as in `staged`. */
  private async changed(path: string, from: string, to: string): Promise<{ files: string; diff: string }> {
    const { files, diff } = await this.diffOf(path, [from, to])
    return { files, diff: redact(diff) }
  }
  /** What one commit changed against its first parent, and its message. */
  async committed(path: string, hash: string): Promise<{ files: string; diff: string; message: string }> {
    const parent = await this.before(path, hash)
    const [changes, message] = await Promise.all([
      this.changed(path, parent, hash),
      this.run(path, ['log', '-n', '1', '--format=%B', hash, '--']),
    ])
    return { ...changes, message: redact(message.trim()) }
  }
  /** What `head` adds since it split from `base`: its commit messages, oldest first, and the changes. */
  async added(path: string, base: string, head: string): Promise<{ files: string; diff: string; messages: string[] }> {
    const commit = async (name: string) =>
      (await this.run(path, ['rev-parse', '--verify', '--end-of-options', `${name}^{commit}`])).trim()
    const [from, to] = await Promise.all([commit(base), commit(head)])
    const [split, log] = await Promise.all([
      this.run(path, ['merge-base', from, to]).catch(() => {
        throw new Error('两边没有共同的起点')
      }),
      this.run(path, ['log', '--max-count=200', '--format=%B%x00', `${from}..${to}`, '--']),
    ])
    const messages = log.split('\0').map((m) => redact(m.trim())).filter(Boolean).reverse()
    return { ...(await this.changed(path, split.trim(), to)), messages }
  }
  /** The commits (short hash and subject, newest first) that `head` leads to and no branch, tag, remote branch or `others` does. */
  async unreferenced(path: string, head: string, others: string[]): Promise<string[]> {
    const args = ['log', '--format=%h %s', head, '--not', '--branches', '--tags', '--remotes', ...others, '--']
    return lines(await this.run(path, args)).map(redact)
  }
  /** The files a hard reset to `hash` would overwrite or remove without them being in any commit. */
  async overwritten(path: string, hash: string): Promise<string[]> {
    const git = (args: string[]) => this.run(path, args)
    return overwritten(git, await this.execute(path, { op: 'status' }) as Status, hash)
  }
  /** Those of these local branches that `git branch -d` would refuse, with the commits that are not merged. */
  async unmerged(path: string, names: string[]): Promise<{ name: string; commits: string[] }[]> {
    const open: { name: string; commits: string[] }[] = []
    for (const name of new Set(names)) {
      const upstream = (await this.run(path, ['for-each-ref', '--format=%(upstream)', `refs/heads/${name}`])).trim()
      const there = upstream && (await this.run(path, ['for-each-ref', '--format=%(refname)', upstream])).trim()
      // As `-d` judges it: against the upstream, else against HEAD.
      const commits = lines(await this.run(path, ['log', '--format=%h %s', `refs/heads/${name}`, '--not', there || 'HEAD', '--']))
      if (commits.length) open.push({ name, commits: commits.map(redact) })
    }
    return open
  }
  /** Which of these files are too big for a snapshot, so that discarding them is final. */
  oversized(path: string, files: string[]): Promise<string[]> {
    return trash.oversized(path, files)
  }
  async init(path: string): Promise<void> {
    await this.run(path, ['init'])
  }
  async clone(url: string, emptyDir: string): Promise<void> {
    checkUrl(url)
    if ((await readdir(emptyDir)).length) throw new Error('克隆目标必须为空目录')
    await this.run(emptyDir, ['clone', '--progress', '--', url, '.'], network)
  }

  /** Lets Git read a repository whose folder another account owns (Git's safe.directory check). */
  async trust(path: string): Promise<void> {
    // Git compares the configured value with forward slashes on every platform.
    const value = path.replace(/\\/g, '/')
    const known = lines(
      await this.run(undefined, ['config', '--global', '--get-all', 'safe.directory'], { allowOne: true }),
    )
    if (!known.includes(value) && !known.includes('*'))
      await this.run(undefined, ['config', '--global', '--add', 'safe.directory', value])
  }

  async execute(
    cwd: string,
    c: Command,
  ): Promise<Answer> {
    c = command.parse(c)
    const git = (args: string[], opts?: Options) => this.run(cwd, args, opts)
    const write = async (args: string[], opts?: Options) => redact((await git(args, opts)).trim())
    /** Runs Git under a signal of its own, so that a cancel of this call does not stop it. */
    const runUnder = (signal: AbortSignal, args: string[], opts?: Options) => run(this.binary, signal, this.progress, cwd, args, opts)
    const state = async () =>
      parseStatus(
        await git(['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all', '--renames']),
      )
    /** Worktrees of this repository; -z needs Git 2.36, older Git gets the newline form. */
    const worktrees = async () => {
      try {
        return parseWorktrees(await git(['worktree', 'list', '--porcelain', '-z']), cwd)
      } catch {
        return parseWorktrees(await git(['worktree', 'list', '--porcelain']).catch(() => ''), cwd, false)
      }
    }
    const hasHead = async () =>
      !!(await git(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowOne: true }))
    const diff = [
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      ...((c.op === 'diff' || c.op === 'compareDiff') && c.context !== undefined ? [`-U${c.context}`] : []),
      ...((c.op === 'diff' || c.op === 'compareDiff') && c.ignoreSpace ? ['--ignore-all-space'] : []),
    ]
    /** Base64 contents of a blob revision such as `HEAD:path`, or undefined if missing or too big. */
    const blob = async (rev: string) => {
      try {
        if (Number(await git(['cat-file', '-s', rev])) > previewLimit) return undefined
        return await git(['cat-file', 'blob', rev], { binary: true })
      } catch {
        return undefined
      }
    }
    const show = (hash: string) => [
      'show',
      '--format=',
      '--first-parent',
      '--diff-merges=first-parent',
      ...diff,
      hash,
    ]
    /**
     * When this repository last fetched, whichever program did it. Git empties FETCH_HEAD before it contacts the remote,
     * so an empty one is a fetch that failed or still runs: the time seen before it stays.
     */
    const lastFetch = async (path: string) => {
      const file = await stat(path).catch(() => undefined)
      if (file?.size) fetchTimes.set(path, Math.round(file.mtimeMs))
      return file && fetchTimes.get(path)
    }
    /** Files under .git that say what goes on in this working tree; one call, as every status needs them. */
    const gitFiles = async () => {
      const names = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'FETCH_HEAD']
      const paths = lines(await git(['rev-parse', ...names.flatMap((name) => ['--git-path', name])])).map((path) => resolve(cwd, path))
      return { running: paths.slice(0, 5), fetchHead: paths[5] }
    }
    /** The merge, rebase, cherry-pick or revert in progress, from the files Git keeps while one runs. */
    const operationIn = (running: string[]): Status['operation'] => {
      const [merge, pick, revert, rebaseMerge, rebaseApply] = running.map((path) => existsSync(path))
      // A rebase stopped on a conflicting pick also leaves CHERRY_PICK_HEAD; the rebase is what to continue.
      return rebaseMerge || rebaseApply ? 'rebase' : merge ? 'merge' : pick ? 'cherry-pick' : revert ? 'revert' : ''
    }
    const operation = async () => operationIn((await gitFiles()).running)
    /** The branch a merge takes its commits from: the local branch of that name, else the remote one; exactly one must match. */
    const mergeSource = async (name: string) => {
      const candidates = [`refs/heads/${name}`, `refs/remotes/${name}`]
      const refs = lines(await git(['for-each-ref', '--format=%(refname)', ...candidates])).filter((r) =>
        candidates.includes(r),
      )
      if (refs.length !== 1) throw new Error('分支不存在或本地与远程分支重名')
      return refs[0]
    }
    /**
     * Commits of `source` that HEAD lacks, newest first, without merge commits (their changes come with
     * the commits they merge). `applied` marks those whose change HEAD already has, found by git cherry.
     */
    const mergeCandidates = async (source: string): Promise<MergeCandidates> => {
      const LIMIT = 300
      const [log, cherry] = await Promise.all([
        git(['log', '-z', '--no-merges', '--topo-order', COMMIT_FORMAT, `-${LIMIT + 1}`, `HEAD..${source}`, '--']),
        git(['cherry', 'HEAD', source]),
      ])
      const applied = new Set(appliedIn(cherry))
      const commits = parseCommits(records(log).map(redact))
      return {
        commits: commits.slice(0, LIMIT).map((c) => ({ ...c, applied: applied.has(c.hash) })),
        more: commits.length > LIMIT,
      }
    }
    /** See the `markedCommits` command. */
    const markedCommits = async (hashes: string[]): Promise<MarkedCommit[]> => {
      if (!hashes.length) return []
      const stdin = (revs: string[]) => ({ input: revs.map((r) => r + '\n').join('') })
      const types = await git(['cat-file', '--batch-check=%(objecttype) %(objectname)'], stdin(hashes))
      const found = lines(types).filter((l) => l.startsWith('commit ')).map((l) => l.slice(7))
      if (!found.length) return []
      const head = (await hasHead()) ? ['HEAD'] : []
      const [log, ahead, loose] = await Promise.all([
        git(['log', '-z', '--decorate=short', COMMIT_FORMAT, '--no-walk=unsorted', '--stdin', '--'], stdin(found)),
        // What HEAD lacks of them (and of what is below them), and what no ref reaches.
        head.length ? git(['rev-list', '--stdin', '^HEAD', '--'], stdin(found)) : git(['rev-list', '--stdin', '--'], stdin(found)),
        git(['rev-list', '--stdin', '--not', '--branches', '--remotes', '--tags', ...head, '--'], stdin(found)),
      ])
      const unmerged = new Set(lines(ahead))
      const lost = new Set(lines(loose))
      return parseCommits(records(log).map(redact)).map((c) => ({
        ...c,
        state: !unmerged.has(c.hash) ? 'merged' : lost.has(c.hash) ? 'lost' : 'waiting',
      }))
    }
    /** See the `branchOnlyCommits` command. */
    const branchOnlyCommits = async (names: string[]): Promise<string[]> => {
      if (!names.length || !(await hasHead())) return []
      const out = await git(['for-each-ref', '--format=%(refname)%00%(upstream)%00%(symref)', 'refs/heads', 'refs/remotes'])
      // origin/HEAD and the like only name another branch again.
      const refs = lines(out).map((l) => l.split('\0')).filter(([, , symref]) => !symref)
      const marked = new Set(names)
      const covered = new Set(refs.filter(([ref]) => marked.has(branchName(ref))).map(([ref]) => ref))
      for (const [ref, upstream] of refs) {
        // The same branch on both sides; a branch merely started from origin/main is not origin/main.
        if (!upstream || !ref.startsWith('refs/heads/') || !upstream.endsWith('/' + ref.slice('refs/heads/'.length))) continue
        if (covered.has(ref)) covered.add(upstream)
        else if (covered.has(upstream)) covered.add(ref)
      }
      const all = new Set(refs.map(([ref]) => ref))
      const marks = [...covered].filter((ref) => all.has(ref))
      if (!marks.length) return []
      const others = [...all].filter((ref) => !covered.has(ref))
      const input = [...marks, '^HEAD', ...others.map((ref) => '^' + ref)].map((r) => r + '\n').join('')
      return lines(await git(['rev-list', '--max-count=5000', '--stdin', '--'], { input }))
    }
    /** See the `unmergedCommits` command. */
    const unmergedCommits = async (hidden: string[]) => {
      const LIMIT = 300
      /** How many branch tips, the latest first, are searched for changes HEAD already has: one Git process each. */
      const CHECKED = 20
      if (!(await hasHead())) return { commits: [], more: false }
      const refs = lines(
        await git(['for-each-ref', '--no-merged=HEAD', '--sort=-committerdate', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/remotes']),
      )
      const left = new Set(hidden)
      // A branch and its remote copy often share a tip, which is searched once.
      const tips = new Set<string>()
      for (const line of refs) {
        const [tip, name] = line.split(' ')
        if (!left.has(branchName(name))) tips.add(tip)
      }
      if (!tips.size) return { commits: [], more: false }
      const answers = await each([...tips].slice(0, CHECKED), (tip) => git(['cherry', 'HEAD', tip]), 4)
      const applied = new Set(answers.flatMap(appliedIn))
      // Read past the limit by as many as may be taken out, so that the list is still full and `more` still true.
      const log = await git(['log', '-z', '--no-merges', '--topo-order', '--decorate=short', COMMIT_FORMAT, `-${LIMIT + 1 + applied.size}`, ...query.branchRefs(hidden), '^HEAD', '--'])
      const commits = parseCommits(records(log).map(redact)).filter((c) => !applied.has(c.hash))
      return { commits: commits.slice(0, LIMIT), more: commits.length > LIMIT }
    }
    /** Whether this full hash names a commit here (a tree, a blob or a hash that is not there is not one). */
    const isCommit = async (hash: string) => (await git(['cat-file', '-t', hash]).catch(() => '')).trim() === 'commit'
    /** The one branch or tag a name means, as a full ref; HEAD stays HEAD. */
    const ref = async (name: string) => {
      if (name === 'HEAD') return name
      checkName(name)
      // A full commit hash names itself, as long as it is a commit here.
      if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(name)) {
        if (!(await isCommit(name))) throw new Error(`找不到 ${name.slice(0, 8)}`)
        return name
      }
      const candidates = [`refs/heads/${name}`, `refs/remotes/${name}`, `refs/tags/${name}`]
      const found = lines(await git(['for-each-ref', '--format=%(refname)', ...candidates])).filter((r) =>
        candidates.includes(r),
      )
      if (found.length !== 1) throw new Error(found.length ? `${name} 同时是分支和标签，无法确定` : `找不到 ${name}`)
      return found[0]
    }
    const refReads = (): Promise<RefReads> =>
      Promise.all([
            git([
              'for-each-ref',
              '--format=%(refname)%00%(upstream:short)%00%(symref)%00%(upstream:track,nobracket)%00%(committerdate:iso-strict)%00%(authorname)%00%(contents:subject)',
              'refs/heads',
              'refs/remotes',
            ]),
            git(['remote', '-v']),
            git([
              'for-each-ref',
              '--sort=-creatordate',
              '--format=%(refname)%00%(objectname)%00%(*objectname)%00%(objecttype)%00%(contents:subject)',
              'refs/tags',
            ]),
            git(['stash', 'list', '-z', '--format=%gd%x00%H%x00%s%x00%cI']),
            git(['for-each-ref', '--merged=HEAD', '--format=%(refname)', 'refs/heads']).catch(() => ''),
            git(['config', '--get-regexp', '^(user\\.(name|email)|core\\.(untrackedcache|fsmonitor))$'], {
              allowOne: true,
            }),
            worktrees(),
          ])
    /** Ref reads from the cache when `cached` and still valid; a fresh read refills it. */
    const refsFor = async (cached: boolean): Promise<RefReads> => {
      const hit = refCache.get(cwd)
      if (cached && hit && hit.generation === generation && Date.now() - hit.at < REFS_TTL) {
        try {
          return await hit.reads
        } catch {
          // The read that filled it failed or was cancelled; read again below.
        }
      }
      const entry = { at: Date.now(), generation, reads: refReads() }
      refCache.set(cwd, entry)
      entry.reads.catch(() => {
        if (refCache.get(cwd) === entry) refCache.delete(cwd)
      })
      return entry.reads
    }
    /** The branch list from the raw for-each-ref output and the names merged into HEAD. */
    const branchList = (refs: string, merged: string): Status['branches'] => {
      const mergedRefs = new Set(lines(merged))
      const list: Status['branches'] = []
      for (const line of lines(refs)) {
        const [ref, upstream, symbolic, track = '', date = '', author = '', subject = ''] = line.split('\0')
        if (!symbolic)
          list.push({
            name: branchName(ref),
            remote: ref.startsWith('refs/remotes/'),
            upstream,
            ...parseTrack(track),
            date,
            merged: mergedRefs.has(ref),
            ...(track === 'gone' && { gone: true }),
            author: redact(author),
            subject: redact(subject),
          })
      }
      return list
    }
    /** Remotes from `git remote -v`. One whose name Git accepts but this app does not is left out instead of failing everything. */
    const remoteEntries = (remoteList: string): Status['remotes'] => {
      const seen = new Set<string>()
      const list: Status['remotes'] = []
      for (const line of lines(remoteList)) {
        const match = /^(\S+)\t(.*) \(fetch\)$/.exec(line)
        if (!match || seen.has(match[1])) continue
        try {
          checkName(match[1])
        } catch {
          continue
        }
        seen.add(match[1])
        list.push({ name: match[1], url: redact(match[2]) })
      }
      return list
    }
    const fullStatus = async (cached = false): Promise<Status> => {
          // Independent reads run side by side; Git handles concurrent readers.
          const [s, [refs, remoteList, tags, stashes, merged, config, worktreeList], files] = await Promise.all([
            state(),
            refsFor(cached),
            gitFiles(),
          ])
          s.fetched = await lastFetch(files.fetchHead)
          s.worktrees = worktreeList
          const identity = config
          s.branches = branchList(refs, merged)
          s.operation = operationIn(files.running)
          // Only a name for the page: a missing one must not cost the whole status.
          const sides = s.changes.some((f) => f.conflict) ? sidesOf(ctx, s).catch(() => undefined) : undefined
          const set = new Set(lines(identity).filter((l) => /^user\.\w+ \S/.test(l)).map((l) => l.split(' ')[0]))
          s.identity = set.has('user.name') && set.has('user.email')
          const setting = (key: string) =>
            lines(config).filter((l) => l.toLowerCase().startsWith(key + ' ')).map((l) => l.slice(key.length + 1).trim().toLowerCase()).at(-1)
          const fsmonitor = setting('core.fsmonitor')
          s.speedup = {
            untrackedCache: setting('core.untrackedcache') === 'true',
            fsmonitor: !!fsmonitor && !['false', 'no', 'off', '0'].includes(fsmonitor),
          }
          if (s.upstream && s.head) {
            const range = async (spec: string) => {
              try {
                return lines(await git(['rev-list', '--max-count=500', spec, '--']))
              } catch {
                return [] // The upstream may be gone.
              }
            }
            ;[s.outgoing, s.incoming] = await Promise.all([range('@{upstream}..HEAD'), range('HEAD..@{upstream}')])
          }
          if (sides) s.sides = await sides
          s.remotes = remoteEntries(remoteList)
          for (const line of lines(tags)) {
            const [ref, object, peeled, type, subject = ''] = line.split('\0')
            s.tags.push({
              name: ref.replace(/^refs\/tags\//, ''),
              hash: peeled || object,
              object,
              // Only an annotated tag has a message of its own; a lightweight one would show its commit's subject.
              ...(type === 'tag' && subject && { message: redact(subject) }),
            })
          }
          const fields = records(stashes)
          for (let i = 0; i + 4 <= fields.length; i += 4) {
            const [ref, hash, message, date] = fields.slice(i, i + 4)
            const index = Number(/^stash@\{(\d+)\}$/.exec(ref)?.[1])
            if (Number.isInteger(index)) s.stashes.push({ index, hash, message: redact(message), date })
          }
          return s
    }
    const ctx: RepoCtx = {
      cwd,
      signal: this.signal,
      git,
      write,
      state,
      hasHead,
      operation,
      ref,
      isCommit,
      version: () => gitVersion(this.binary, git),
    }
    if ('name' in c && c.op !== 'setIdentity') checkName(c.name)
    if (c.op === 'create' && c.from) checkName(c.from)
    if (c.op === 'pruneMerged' || c.op === 'deleteBranches') c.names.forEach(checkName)
    if ('url' in c) checkUrl(c.url)
    if ('remote' in c) checkName(c.remote)
    switch (c.op) {
      case 'status':
        return fullStatus(!!c.cached)
      case 'refs': {
        // Branches, remotes and worktrees only: no working tree scan, so a list of many repositories can read this cheaply.
        const [refs, remoteList, , , merged, , worktreeList] = await refsFor(!!c.cached)
        const here = worktreeList.find((w) => w.current)
        return {
          branch: here?.branch ?? '',
          detached: !!here && !here.branch,
          branches: branchList(refs, merged),
          remotes: remoteEntries(remoteList),
          worktrees: worktreeList,
        }
      }
      case 'lineStats': {
        // Line counts for each change list: unstaged (worktree against index) and staged (index against HEAD).
        // Untracked files have no diff and get no count. A side the caller marks empty runs no git command.
        const [work, index] = await Promise.all([
          c.work ? git(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '--numstat', '-z', '--']) : '',
          c.index
            ? git(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '--numstat', '-z', '--'])
            : '',
        ])
        const toList = (text: string) =>
          [...parseNumstat(text)].map(([path, { added, removed }]) => ({ path, added, removed }))
        return { work: toList(work), index: toList(index) }
      }
      case 'summary': {
        // Untracked folders count once (-unormal), which keeps this cheap in large trees.
        const [raw, remoteList, fetched] = await Promise.all([
          git(['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=normal']),
          git(['remote']),
          gitFiles().then((files) => lastFetch(files.fetchHead)),
        ])
        const s = parseStatus(raw)
        return {
          head: s.head,
          branch: s.branch,
          detached: s.detached,
          upstream: s.upstream,
          ahead: s.ahead,
          behind: s.behind,
          changes: s.changes.length,
          tracked: s.changes.filter((f) => f.x !== '?').length,
          conflicts: s.changes.filter((f) => f.conflict).length,
          remote: upstreamRemote(s.upstream, lines(remoteList)),
          fetched,
        }
      }
      case 'history': {
        if (!(await hasHead())) return []
        // Chosen branches are resolved like every other name, so an ambiguous one fails instead of guessing.
        const chosen = c.refs?.length ? await Promise.all(c.refs.map(ref)) : undefined
        const args = [
          'log',
          c.byDate ? '--date-order' : '--topo-order',
          ...query.historyRefs(c, !!chosen),
          '-z',
          '--decorate=short',
          COMMIT_FORMAT,
          '-50',
          `--skip=${c.skip}`,
        ]
        args.push(...query.historyArgs(c))
        if (c.days) args.push(`--since=${c.days}.days.ago`)
        if (c.since) args.push(`--since=${c.since}T00:00:00`)
        if (c.until) args.push(`--until=${c.until}T23:59:59`)
        if (c.path) checkPath(c.path)
        const tail = [...(chosen ?? ['HEAD']), '--', ...(c.path ? [c.path] : [])]
        const read = async () => parseCommits(records(await git([...args, ...tail])).map(redact))
        if (!c.path) return read()
        // A path leaves out the commits in between, and with them the parents the graph joins rows by. --parents makes
        // Git name the nearest ones that are listed; the commits keep their real parents for everything else.
        const [commits, rewritten, tip] = await Promise.all([
          read(),
          git([...args.map((a) => (a === COMMIT_FORMAT ? '--format=%H %P' : a)).filter((a) => a !== '-z'), '--parents', ...tail]),
          git(['log', '-1', '--format=%H', 'HEAD', '--', c.path]),
        ])
        const joined = new Map(lines(rewritten).map((line) => {
          const [hash, ...parents] = line.trim().split(' ')
          return [hash, parents]
        }))
        return commits.map((commit) => ({
          ...commit,
          graphParents: joined.get(commit.hash),
          ...(commit.hash === tip.trim() && { graphHead: true }),
        }))
      }
      case 'commitInfo': {
        if (c.rev.startsWith('refs/')) checkName(c.rev)
        const [commit] = parseCommits(
          records(await git(['log', '-1', '-z', '--decorate=short', COMMIT_FORMAT, `${c.rev}^{commit}`, '--'])).map(redact),
        )
        if (!commit) throw new Error('找不到该提交')
        return commit
      }
      // Both end an operation that stopped at a conflict, so they go to the operation log like any other write.
      case 'abort':
        return undo.record(ctx, c.op, async () => {
          const op = await operation()
          if (!op) throw new Error('当前没有可以中止的合并、变基、拣选或还原')
          const changed = (await state()).changes.filter((f) => f.x !== '?')
          // What was staged and then edited again exists twice; the newer record is the one on disk.
          const twice = changed.filter((f) => !f.conflict && f.x !== '.' && f.y !== '.').map((f) => f.path)
          await trash.snapshotStaged(ctx, 'abortStaged', twice)
          await trash.snapshot(ctx, c.op, changed.map((f) => f.path), { lossy: c.lossy })
          return write([op, '--abort'])
        })
      case 'continue':
        return undo.record(ctx, c.op, async () => {
          const op = await operation()
          if (!op) throw new Error('当前没有进行中的合并、变基、拣选或还原')
          if ((await state()).changes.some((f) => f.conflict)) throw new Error('还有冲突文件，请先解决并暂存')
          // The default messages are kept; no editor opens. Without one Git would leave its "# Conflicts" notes in.
          if (op === 'merge') return write(['commit', '--no-edit', '--cleanup=strip'])
          return write(['-c', 'core.editor=true', op, '--continue'])
        })
      case 'compare': {
        const [base, head] = await Promise.all([ref(c.base), ref(c.head)])
        const LIMIT = 300
        const side = async (from: string, to: string) =>
          parseCommits(
            records(await git(['log', '-z', '--decorate=short', COMMIT_FORMAT, `-${LIMIT + 1}`, `${from}..${to}`, '--'])).map(
              redact,
            ),
          )
        const [ahead, behind, nameStatus, numstat] = await Promise.all([
          side(base, head),
          side(head, base),
          git(['diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', `${base}...${head}`, '--']),
          git(['diff', '--no-ext-diff', '--no-textconv', '-M', '--numstat', '-z', `${base}...${head}`, '--']),
        ])
        return {
          ahead: ahead.slice(0, LIMIT),
          behind: behind.slice(0, LIMIT),
          files: parseDetailFiles(nameStatus, numstat),
          more: ahead.length > LIMIT || behind.length > LIMIT,
        }
      }
      case 'compareDiff': {
        checkPath(c.path)
        const [base, head] = await Promise.all([ref(c.base), ref(c.head)])
        return redact(await git(['diff', ...diff, '-M', `${base}...${head}`, '--', c.path]))
      }
      case 'setIdentity': {
        if (/\p{Cc}|[<>]/u.test(c.name + c.email)) throw new Error('姓名或邮箱含有无效字符')
        await git(['config', '--global', 'user.name', c.name])
        return write(['config', '--global', 'user.email', c.email])
      }
      case 'detail': {
        const [message, nameStatus, numstat, signature] = await Promise.all([
          git(['log', '-1', '--format=%B', c.hash, '--']),
          git([...show(c.hash), '--name-status', '-z', '--']),
          git([...show(c.hash), '--numstat', '-z', '--']),
          query.signature(ctx, c.hash).catch(() => undefined),
        ])
        return {
          message: redact(message.trimEnd()),
          files: parseDetailFiles(nameStatus, numstat),
          // Unsigned commits carry no signature field at all.
          ...(signature && signature.state !== 'none' && { signature }),
        }
      }
      case 'contains':
        return query.contains(ctx, c)
      case 'fileHistory':
        return query.fileHistory(ctx, c)
      case 'lineHistory':
        return query.lineHistory(ctx, c)
      case 'blame':
        return query.blame(ctx, c)
      case 'compareRange':
        return query.compareRange(ctx, c)
      case 'rangeFileDiff':
        return query.rangeFileDiff(ctx, c)
      case 'rangeDiff':
        return query.rangeDiff(ctx, c)
      case 'predict':
        return predict(ctx, c.what)
      case 'rewritePreview':
        return rewrite.rewritePreview(ctx, c.plan)
      case 'undoLog':
        return undo.undoLog(ctx)
      case 'conflict':
        return readConflict(ctx, c.path)
      case 'trashLog':
        return trash.trashLog(ctx)
      case 'trashDiff':
        return trash.trashDiff(ctx, c.id, c.path, diff)
      case 'insights':
        return insights(ctx)
      case 'beats':
        return beats(ctx)
      case 'authors':
        return recentAuthors(ctx, c.self)
      case 'lostCommits':
        return trash.lostCommits(ctx)
      case 'diff': {
        checkPath(c.path)
        if (c.side === 'commit') {
          if (!c.hash) throw new Error('缺少提交哈希')
          return redact(await git([...show(c.hash), '--', c.path]))
        }
        if (
          c.side === 'work' &&
          records(await git(['ls-files', '--others', '--exclude-standard', '-z', '--', c.path])).includes(c.path)
        ) {
          return redact(
            await git(['diff', '--no-index', ...diff, '--', '/dev/null', c.path], { allowOne: true }),
          )
        }
        return redact(
          await git(['diff', ...diff, ...(c.side === 'index' ? ['--cached'] : []), '--', c.path]),
        )
      }
      case 'blob': {
        checkPath(c.path)
        if (c.oldPath) checkPath(c.oldPath)
        const before = c.oldPath ?? c.path
        if (c.side === 'commit') {
          if (!c.hash) throw new Error('缺少提交哈希')
          return { before: await blob(`${c.hash}^:${before}`), after: await blob(`${c.hash}:${c.path}`) }
        }
        if (c.side === 'index') return { before: await blob(`HEAD:${before}`), after: await blob(`:${c.path}`) }
        // Working tree: read the file itself, refusing links and anything outside the repository.
        const file = join(cwd, c.path)
        let after: string | undefined
        try {
          const info = await lstat(file)
          const real = await realpath(file)
          const inside = relative(await realpath(cwd), real)
          if (info.isFile() && info.size <= previewLimit && inside && !inside.startsWith('..') && !isAbsolute(inside))
            after = (await readFile(real)).toString('base64')
        } catch {
          after = undefined
        }
        return { before: await blob(`:${c.path}`), after }
      }
    }
    const s = await state()
    return undo.RECORDED.has(c.op) ? undo.record(ctx, c.op, writeStep, c.op === 'undo' ? c.id : undefined) : writeStep()
    async function writeStep(): Promise<Answer> {
    if (s.changes.some((f) => f.conflict) && !duringConflict.has(c.op))
      throw new Error('存在未解决的冲突，请先解决冲突并暂存')
    if ('remote' in c && !lines(await git(['remote'])).includes(c.remote)) throw new Error('远程不存在')
    switch (c.op) {
      case 'stage':
      case 'unstage':
      case 'discard': {
        const changes = new Map(s.changes.map((f) => [f.path, f]))
        const paths = new Set<string>()
        for (const file of c.files) {
          checkPath(file)
          const f = changes.get(file)
          if (
            !f ||
            (c.op === 'discard' && (f.y === '?' || f.y === '.')) ||
            (c.op === 'unstage' && (f.x === '?' || f.x === '.'))
          )
            throw new Error('文件状态已变化或操作不适用，请刷新')
          paths.add(file)
          if (c.op === 'unstage' && f.x === 'R' && f.oldPath) paths.add(f.oldPath)
        }
        const args =
          c.op === 'stage'
            ? ['add', '-A']
            : c.op === 'discard'
              ? ['restore', '--worktree']
              : (await hasHead())
                ? ['restore', '--staged']
                : ['rm', '--cached']
        if (c.op === 'discard') await trash.snapshot(ctx, c.op, [...paths], { lossy: c.lossy })
        return write([...args, ...FROM_STDIN], pathInput(paths))
      }
      case 'patch': {
        checkPath(c.path)
        const file = s.changes.find((f) => f.path === c.path)
        if (!file || file.x === '?' || file.conflict) throw new Error('文件状态已变化或不支持按行操作，请刷新')
        const text = await git(['diff', ...(c.mode === 'unstage' ? ['--cached'] : []), ...diff, '--', c.path])
        const patch = buildPatch(text, c.hunk, c.from, c.to, c.header, c.mode)
        const target = c.mode === 'discard' ? ['-R'] : c.mode === 'unstage' ? ['--cached', '-R'] : ['--cached']
        if (c.mode === 'discard') await trash.snapshot(ctx, c.op, [c.path], { lossy: c.lossy })
        return write(['apply', ...target, '--recount', '--whitespace=nowarn', '-'], { input: patch })
      }
      case 'resolveOurs':
      case 'resolveTheirs':
        return resolveSide(ctx, c.op === 'resolveOurs' ? 'ours' : 'theirs', c.files, c.lossy)
      case 'cherryPick':
      case 'revert': {
        if (s.changes.length) throw new Error('请先提交或储藏本地更改')
        if (!(await hasHead())) throw new Error('还没有提交')
        const [, ...parents] = (await git(['rev-list', '--parents', '-n', '1', c.hash])).trim().split(' ')
        if (parents.length > 1 && !c.mainline) throw new Error('合并提交需要指定主线')
        if (c.mainline && c.mainline > parents.length) throw new Error('这个提交没有这个父提交')
        if (c.mainline && parents.length < 2) throw new Error('只有合并提交需要指定主线')
        return write([
          c.op === 'cherryPick' ? 'cherry-pick' : 'revert',
          '--no-edit',
          ...(c.mainline ? ['-m', String(c.mainline)] : []),
          c.hash,
        ])
      }
      case 'checkout': {
        if (await operation()) throw new Error('请先完成或中止进行中的合并、变基、拣选或还原')
        if (!(await isCommit(c.hash))) throw new Error('找不到该提交')
        return write(['switch', '--detach', '--no-overwrite-ignore', '--', c.hash])
      }
      case 'rebase': {
        if (s.detached) throw new Error('请先切换到本地分支')
        if (s.changes.some((f) => f.x !== '?')) throw new Error('变基前请先提交或储藏已跟踪文件的更改')
        if (await operation()) throw new Error('请先完成或中止进行中的合并、变基、拣选或还原')
        const onto = await ref(c.onto)
        if (onto === `refs/heads/${s.branch}`) throw new Error('不能变基到自己')
        return write(['rebase', '--no-autostash', onto])
      }
      case 'resetTo': {
        if (s.detached) throw new Error('请先切换到本地分支')
        if (await operation()) throw new Error('请先完成或中止进行中的合并、变基、拣选或还原')
        // Onto any commit, as `git reset` does. Only a hard reset has something to do at the commit the branch is at.
        if (c.hash === s.head && c.mode !== 'hard') throw new Error('当前分支已经在这个提交')
        if (!(await isCommit(c.hash))) throw new Error('找不到该提交')
        if (c.mode === 'hard') {
          // What it overwrites is kept first, as with a discard. What was staged and then edited again exists twice.
          const twice = s.changes.filter((f) => f.x !== '?' && f.x !== '.' && f.y !== '.').map((f) => f.path)
          await trash.snapshotStaged(ctx, 'resetTo', twice)
          await trash.snapshot(ctx, 'resetTo', await overwritten(git, s, c.hash), { lossy: c.lossy })
        }
        return write(['reset', `--${c.mode}`, c.hash, '--'])
      }
      case 'setUpstream': {
        checkName(c.upstream)
        const found = lines(await git(['for-each-ref', '--format=%(refname)', `refs/heads/${c.name}`, `refs/remotes/${c.upstream}`]))
        if (!found.includes(`refs/heads/${c.name}`)) throw new Error('本地分支不存在')
        if (!found.includes(`refs/remotes/${c.upstream}`)) throw new Error('远程分支不存在，请先 Fetch')
        return write(['branch', `--set-upstream-to=refs/remotes/${c.upstream}`, '--', c.name])
      }
      case 'unsetUpstream': {
        const [, upstream = ''] = lines(await git(['for-each-ref', '--format=%(refname)%00%(upstream)', `refs/heads/${c.name}`]))
          .map((l) => l.split('\0'))
          .find(([name]) => name === `refs/heads/${c.name}`) ?? []
        if (!upstream) throw new Error('这个分支没有上游')
        return write(['branch', '--unset-upstream', '--', c.name])
      }
      case 'renameRemote':
        checkName(c.next)
        return write(['remote', 'rename', '--', c.name, c.next])
      case 'stashBranch': {
        const ref = `stash@{${c.index}}`
        const actual = (await git(['rev-parse', '--verify', '--quiet', ref], { allowOne: true })).trim()
        if (actual !== c.hash) throw new Error('储藏列表已变化，请刷新')
        return write(['stash', 'branch', c.name, ref])
      }
      case 'pruneMerged': {
        const now = await fullStatus()
        const busy = new Set(now.worktrees.map((w) => w.branch))
        const safe = new Set(
          now.branches.filter((b) => !b.remote && b.merged && b.name !== s.branch && !busy.has(b.name)).map((b) => b.name),
        )
        const names = c.names.filter((n) => safe.has(n))
        if (!names.length) throw new Error('没有可清理的已合并分支，请刷新')
        return write(['branch', '-d', '--', ...names])
      }
      case 'commit':
        if (!c.message.trim()) throw new Error('提交信息不能为空')
        if (c.amend && !(await hasHead())) throw new Error('还没有可修改的提交')
        return write(['commit', ...(c.amend ? ['--amend'] : []), '-F', '-'], { input: c.message })
      case 'undoCommit': {
        if (s.head !== c.hash) throw new Error('最新提交已变化，请刷新')
        if (await operation()) throw new Error('请先完成或中止进行中的合并、变基、拣选或还原，再撤销提交')
        const [, ...parents] = (await git(['rev-list', '--parents', '-n', '1', c.hash])).trim().split(' ')
        if (!parents.length) {
          // There is nothing to go back to: the branch goes, its files stay staged, as before the first commit.
          if (s.detached) throw new Error('分离 HEAD 时不能撤销首个提交')
          return write(['update-ref', '-d', `refs/heads/${s.branch}`, c.hash])
        }
        // A merge goes back to its first parent, with what the merge brought in staged.
        return write(['reset', '--soft', parents[0]])
      }
      case 'stashPush': {
        const message = c.message?.trim()
        if (c.files) {
          // A staged rename is only whole with the name it left.
          const left = (f: Status['changes'][number]) => (f.x === 'R' && f.oldPath ? [f.oldPath] : [])
          const paths = new Set<string>()
          let untracked = false
          for (const file of c.files) {
            checkPath(file)
            const change = s.changes.find((f) => f.path === file)
            if (!change) throw new Error('文件状态已变化或操作不适用，请刷新')
            for (const name of [file, ...left(change)]) paths.add(name)
            untracked ||= change.x === '?'
          }
          const staged = s.changes.filter((f) => f.x !== '.' && f.x !== '?')
          const chosen = staged.filter((f) => paths.has(f.path))
          const others = staged.filter((f) => !paths.has(f.path)).flatMap((f) => [f.path, ...left(f)])
          const unstage = async (names: string[], env?: Options['env']) => {
            if (names.length && (await hasHead())) await git(['restore', '--staged', ...FROM_STDIN], { ...pathInput(names), env })
          }
          // git stash records the whole index whatever files it is given, and refuses a name the index lacks. So it
          // works on a copy, in which the other files and the old names of renames are not staged. A failure
          // leaves the real index as it was.
          const output = await withTemp(async (folder) => {
            const env = { GIT_INDEX_FILE: await copyIndex(ctx, folder) }
            await unstage([...others.filter((name) => !paths.has(name)), ...chosen.flatMap(left)], env)
            return write(
              ['stash', 'push', ...(untracked ? ['--include-untracked'] : []), ...(message ? ['-m', message] : []), ...FROM_STDIN],
              { ...pathInput(paths), env },
            )
          })
          await unstage(chosen.flatMap((f) => [f.path, ...left(f)]))
          return output
        }
        const relevant = c.untracked ? s.changes : s.changes.filter((f) => f.x !== '?')
        if (!relevant.length) throw new Error('没有可储藏的更改')
        return write([
          'stash',
          'push',
          ...(c.untracked ? ['--include-untracked'] : []),
          ...(message ? ['-m', message] : []),
          // Without a pathspec, GIT_LITERAL_PATHSPECS makes --include-untracked leave untracked files behind.
          '--',
          '.',
        ])
      }
      case 'stashApply':
      case 'stashPop':
      case 'stashDrop': {
        const ref = `stash@{${c.index}}`
        const actual = (await git(['rev-parse', '--verify', '--quiet', ref], { allowOne: true })).trim()
        if (actual !== c.hash) throw new Error('储藏列表已变化，请刷新')
        const verb = { stashApply: 'apply', stashPop: 'pop', stashDrop: 'drop' }[c.op]
        return write(['stash', verb, ref])
      }
      case 'tagCreate': {
        const message = c.message?.trim()
        // Every command that takes "a branch or tag" refuses a name that is both (see `ref`), so a branch of
        // that name (local or remote-tracking) blocks the tag as well as another tag does.
        const own = `refs/tags/${c.name}`
        const candidates = [own, `refs/heads/${c.name}`, `refs/remotes/${c.name}`]
        const taken = lines(await git(['for-each-ref', '--format=%(refname)', ...candidates])).filter((r) =>
          candidates.includes(r),
        )
        if (taken.includes(own)) throw new Error('标签已存在')
        if (taken.length) throw new Error('已有同名分支，标签会与它混淆')
        return message
          ? write(['tag', '-a', '-F', '-', c.name, c.hash], { input: message })
          : write(['tag', c.name, c.hash])
      }
      case 'tagDelete':
        if (!lines(await git(['tag', '-l', '--', c.name])).includes(c.name)) throw new Error('标签不存在')
        return write(['tag', '-d', c.name])
      case 'tagInfo': {
        // `--points-at` also finds an annotated tag whose commit is `hash`. Records end with RS (0x1e), as the
        // message of an annotated tag has newlines of its own.
        const out = await git([
          'for-each-ref',
          '--points-at',
          c.hash,
          '--sort=-creatordate',
          '--format=%(refname)%00%(objectname)%00%(objecttype)%00%(taggername)%00%(taggerdate:iso-strict)%00%(contents)%1e',
          'refs/tags',
        ])
        const tags: TagInfo[] = []
        for (const record of out.split('\x1e')) {
          const [ref, object, type, tagger, date, ...rest] = record.replace(/^\n/, '').split('\0')
          if (!ref?.startsWith('refs/tags/')) continue
          const annotated = type === 'tag'
          tags.push({
            name: ref.slice('refs/tags/'.length),
            object,
            annotated,
            message: annotated ? redact(rest.join('\0').trim()) : '',
            tagger: annotated ? redact(tagger) : '',
            date: annotated ? date : '',
          })
        }
        return tags
      }
      case 'remoteTags':
      case 'tagDeleteRemote': {
        const wanted = new Set(c.op === 'remoteTags' ? c.names : [c.name])
        // --refs leaves out the peeled "^{}" lines of annotated tags, which are not tags of their own.
        const found: RemoteTag[] = []
        for (const line of lines(await git(['ls-remote', '--tags', '--refs', '--', c.remote]))) {
          const [object, ref] = line.split('\t')
          const name = ref?.replace(/^refs\/tags\//, '')
          if (object && name && wanted.has(name)) found.push({ name, object })
        }
        if (c.op === 'remoteTags') return found
        if (!found.length) throw new Error('远程没有这个标签')
        // Deleted only if it still points where it was just read.
        return write(
          ['push', '--progress', `--force-with-lease=refs/tags/${c.name}:${found[0].object}`, '--delete', '--', c.remote, `refs/tags/${c.name}`],
          network,
        )
      }
      case 'pushTag':
        if (!lines(await git(['tag', '-l', '--', c.name])).includes(c.name)) throw new Error('标签不存在')
        return write(
          ['push', '--progress', '--', c.remote, `refs/tags/${c.name}:refs/tags/${c.name}`],
          network,
        )
      case 'create':
        return write(['switch', '-c', c.name, ...(c.from ? [c.from] : [])])
      case 'switch':
      case 'track': {
        // Checking out a remote branch that already has a local branch: switch to that one.
        let local: string | false | undefined
        if (c.op === 'track') {
          const heads = lines(await git(['for-each-ref', '--format=%(refname:short)%00%(upstream:short)', 'refs/heads']))
          const branches = heads.map((l) => {
            const [name, upstream = ''] = l.split('\0')
            return { name, upstream, remote: false }
          })
          local = trackingBranch(branches, c.name, lines(await git(['remote'])))
        }
        if (local === false && !c.as)
          throw new Error(`本地已有同名分支，但它没有跟踪 ${c.name}。可以换一个名称检出它，或先切换到本地分支。`)
        if (c.as) checkName(c.as)
        const target = c.as ?? (local || c.name)
        const args =
          c.op === 'switch' || (local && !c.as)
            ? ['switch', '--no-overwrite-ignore', '--no-guess', '--', target]
            : c.as
              ? ['switch', '--no-overwrite-ignore', '--track', '-c', c.as, `refs/remotes/${c.name}`]
              : ['switch', '--no-overwrite-ignore', '--track', '--', `refs/remotes/${c.name}`]
        if (!c.stash || !s.changes.length) return write(args)
        if (s.changes.some((f) => f.conflict)) throw new Error('有未解决的冲突，不能储藏')
        const from = s.detached ? s.head?.slice(0, 7) : s.branch
        // Stopped half way, Git leaves some files switched and the index locked, and the changes could not be put back. So
        // a cancel lets the step under way come to its end and counts before the next one.
        const ending = new AbortController()
        let patience: NodeJS.Timeout | undefined
        const onCancel = () => (patience = setTimeout(() => ending.abort(), switchLimits.grace))
        const step = async (args: string[]) => {
          if (ctx.signal.aborted) throw new Error('操作已取消')
          return redact((await runUnder(ending.signal, args)).trim())
        }
        const recover = (args: string[], opts?: Options) => runUnder(new AbortController().signal, args, opts)
        const newest = async () => (await recover(['rev-parse', '--verify', '-q', 'refs/stash'], { allowOne: true })).trim()
        const before = await newest()
        ctx.signal.addEventListener('abort', onCancel, { once: true })
        try {
          // The pathspec matters: GIT_LITERAL_PATHSPECS otherwise leaves untracked files behind.
          await step(['stash', 'push', '--include-untracked', '-m', `切换到 ${target} 前自动储藏（来自 ${from}）`, '--', '.'])
          return await step(args)
        } catch (e) {
          // Put the changes back so a failed switch leaves the work as it was. With nothing it can stash (changes inside
          // a submodule only) push succeeds without making an entry.
          if ((await newest()) !== before)
            await recover(['stash', 'pop', '--index']).catch(() => {
              throw new Error(`${e instanceof Error ? e.message : String(e)}\n原来的改动没能放回工作区，仍在最新的一条储藏中，请从储藏恢复。`)
            })
          throw e
        } finally {
          clearTimeout(patience)
          ctx.signal.removeEventListener('abort', onCancel)
        }
      }
      case 'rename':
        checkName(c.next)
        return write(['branch', '-m', '--', c.name, c.next])
      case 'delete':
        return write(['branch', c.force ? '-D' : '-d', '--', c.name])
      case 'deleteBranches': {
        const st = await fullStatus()
        const local = new Set(st.branches.filter((b) => !b.remote).map((b) => b.name))
        // Branches checked out in any worktree, the current one included, cannot be deleted here.
        const held = new Set(st.worktrees.filter((w) => w.branch).map((w) => w.branch))
        const deleted: string[] = []
        const kept: string[] = []
        for (const name of new Set(c.names)) {
          if (!local.has(name)) kept.push(`${name}（不是本地分支）`)
          else if (held.has(name)) kept.push(`${name}（已在工作树中检出）`)
          else
            try {
              await git(['branch', c.force ? '-D' : '-d', '--', name])
              deleted.push(name)
            } catch {
              kept.push(`${name}（未合并到当前分支，Git 拒绝删除）`)
            }
        }
        if (!deleted.length) throw new Error(`没有删除任何分支：${kept.join('、')}`)
        return kept.length
          ? `已删除 ${deleted.length} 个分支；未删除：${kept.join('、')}`
          : `已删除 ${deleted.length} 个分支`
      }
      case 'merge': {
        if (s.changes.some((f) => f.x !== '?')) throw Error('合并前请先提交或储藏已跟踪文件的更改')
        const source = await mergeSource(c.name)
        if (!c.pick) return write(['merge', '--no-overwrite-ignore', '--no-edit', '--', source])
        const { commits, more } = await mergeCandidates(source)
        if (more) throw Error('可合并的提交超过 300 个，请整个分支合并')
        const open = commits.filter((x) => !x.applied)
        // A commit added to the branch after the list was read was never offered; it must not be left out silently.
        const shown = new Set(c.pick.shown)
        if (open.some((x) => !shown.has(x.hash))) throw Error('分支上有新的提交，请重新打开合并窗口')
        const ticked = new Set(c.pick.ticked)
        // The list is newest first; cherry-pick needs the picked ones oldest first, as they were made.
        const picked = open.filter((x) => ticked.has(x.hash)).reverse()
        if (!picked.length) throw Error('没有选择要合并的提交')
        if (picked.length === open.length) return write(['merge', '--no-overwrite-ignore', '--no-edit', '--', source])
        // A picked commit that adds nothing after the earlier picks is kept empty; otherwise cherry-pick stops and waits.
        return write(['cherry-pick', '--keep-redundant-commits', '--no-edit', ...picked.map((x) => x.hash)])
      }
      case 'mergeCandidates':
        return mergeCandidates(await mergeSource(c.name))
      case 'unmergedCommits':
        return unmergedCommits(c.hidden ?? [])
      case 'markedCommits':
        return markedCommits(c.hashes)
      case 'branchOnlyCommits':
        return branchOnlyCommits(c.branches)
      case 'addRemote':
        return write(['remote', 'add', c.name, c.url])
      case 'editRemote':
        return write(['remote', 'set-url', c.name, c.url])
      case 'removeRemote':
        return write(['remote', 'remove', c.name])
      case 'fetch':
        return write(['fetch', c.prune ? '--prune' : '--no-prune', '--progress', '--', c.remote], network)
      case 'worktreeAdd': {
        checkName(c.branch)
        if (c.from) checkName(c.from)
        const path = await checkWorktreePath(c.path, cwd)
        const known = (await fullStatus()).branches
        if (c.create) {
          if (known.some((b) => !b.remote && b.name === c.branch)) throw new Error('已有同名分支')
          return write(['worktree', 'add', '-b', c.branch, '--', path, c.from ? await ref(c.from) : 'HEAD'])
        }
        if (!known.some((b) => !b.remote && b.name === c.branch)) throw new Error(`找不到本地分支 ${c.branch}`)
        return write(['worktree', 'add', '--', path, c.branch])
      }
      case 'worktreeRemove': {
        const target = (await worktrees()).find((w) => relative(w.path, resolve(c.path)) === '')
        if (!target) throw new Error('找不到该工作树，请刷新')
        if (target.main) throw new Error('不能删除主工作树')
        if (target.current) throw new Error('不能删除正在使用的工作树，请从其他工作树操作')
        if (target.locked) throw new Error(`工作树已锁定：${target.locked}`)
        return write(['worktree', 'remove', ...(c.force ? ['--force'] : []), '--', target.path])
      }
      case 'speedup': {
        const set = async (key: string) => !!(await git(['config', '--local', '--get-all', key], { allowOne: true })).trim()
        if (!c.enable) {
          for (const key of ['core.fsmonitor', 'core.untrackedCache'])
            if (await set(key)) await git(['config', '--local', '--unset-all', key])
          await git(['fsmonitor--daemon', 'stop'], { allowOne: true }).catch(() => '')
          return '已关闭 Git 加速'
        }
        await git(['config', '--local', 'core.untrackedCache', 'true'])
        // Git's own file monitor ships for Windows and macOS from Git 2.37.
        const [major = 0, minor = 0] = (/(\d+)\.(\d+)/.exec(await git(['--version']))?.slice(1) ?? []).map(Number)
        const builtin =
          (process.platform === 'win32' || process.platform === 'darwin') && (major > 2 || (major === 2 && minor >= 37))
        if (builtin) await git(['config', '--local', 'core.fsmonitor', 'true'])
        // The commit-graph file with changed-path filters speeds up history, file history and path filters.
        const graph = await query.writeCommitGraph(ctx).then(
          () => '',
          (e: unknown) => `；提交图文件未能写入：${e instanceof Error ? e.message : String(e)}`,
        )
        return (builtin ? '已开启未跟踪文件缓存和文件监视' : '已开启未跟踪文件缓存；这台电脑的 Git 不带文件监视') + graph
      }
      case 'worktreePrune':
        return write(['worktree', 'prune', '--verbose'])
      case 'worktreeLock':
      case 'worktreeUnlock':
      case 'worktreeMove': {
        const target = (await worktrees()).find((w) => relative(w.path, resolve(c.path)) === '')
        if (!target) throw new Error('找不到该工作树，请刷新')
        if (target.main) throw new Error('不能对主工作树执行这个操作')
        if (c.op === 'worktreeLock') {
          if (target.locked) throw new Error('工作树已经锁定')
          const reason = c.reason?.trim()
          if (reason && /\p{Cc}/u.test(reason)) throw new Error('原因不能包含控制字符')
          return write(['worktree', 'lock', ...(reason ? ['--reason', reason] : []), '--', target.path])
        }
        if (c.op === 'worktreeUnlock') {
          if (!target.locked) throw new Error('工作树没有锁定')
          return write(['worktree', 'unlock', '--', target.path])
        }
        if (target.current) throw new Error('不能移动正在使用的工作树，请从其他工作树操作')
        if (target.locked) throw new Error(`工作树已锁定：${target.locked}`)
        if (target.prunable) throw new Error('这个工作树的目录已不存在，请用“重新定位”')
        return write(['worktree', 'move', '--', target.path, await checkWorktreePath(c.to, cwd)])
      }
      case 'worktreeRepair': {
        if (!c.path) return write(['worktree', 'repair'])
        if (!isAbsolute(c.path) || /\p{Cc}/u.test(c.path)) throw new Error('请填写工作树的完整路径')
        const dir = await stat(c.path).catch(() => undefined)
        if (!dir?.isDirectory()) throw new Error('这个目录不存在')
        return write(['worktree', 'repair', '--', resolve(c.path)])
      }
      case 'pushBranch': {
        const branches = lines(
          await git(['for-each-ref', '--format=%(refname:short)%00%(upstream:short)%00%(objectname)', `refs/heads/${c.name}`]),
        ).map((l) => l.split('\0'))
        const [, upstream = ''] = branches.find(([name]) => name === c.name) ?? []
        if (!branches.some(([name]) => name === c.name)) throw new Error('本地分支不存在')
        const target = upstream.startsWith(`${c.remote}/`) ? upstream.slice(c.remote.length + 1) : c.name
        checkName(target)
        const args = ['push', '--progress']
        if (!upstream) args.push('--set-upstream')
        if (c.force) {
          // Only overwrite what this repository last saw there; someone else's newer push is kept.
          const seen = (
            await git(['rev-parse', '--verify', '--quiet', `refs/remotes/${c.remote}/${target}`], { allowOne: true })
          ).trim()
          if (!seen) throw new Error('远程没有这个分支，不需要强制推送')
          args.push(`--force-with-lease=refs/heads/${target}:${seen}`, '--force-if-includes')
        }
        return write([...args, '--', c.remote, `refs/heads/${c.name}:refs/heads/${target}`], network)
      }
      case 'deleteRemoteBranch': {
        const remotes = lines(await git(['remote']))
        const remote = remotes.filter((r) => c.name.startsWith(r + '/')).sort((a, b) => b.length - a.length)[0]
        if (!remote) throw new Error('找不到这个远程分支所属的远程')
        const branch = c.name.slice(remote.length + 1)
        checkName(branch)
        const seen = (
          await git(['rev-parse', '--verify', '--quiet', `refs/remotes/${c.name}`], { allowOne: true })
        ).trim()
        if (!seen) throw new Error('远程分支不存在，请先 Fetch')
        // Deleted only if it still points where this repository last saw it.
        return write(['push', '--progress', `--force-with-lease=refs/heads/${branch}:${seen}`, '--delete', '--', remote, `refs/heads/${branch}`], network)
      }
      case 'pull':
      case 'push': {
        if (s.detached) throw new Error('请先切换到本地分支')
        const target = s.upstream.startsWith(`${c.remote}/`)
          ? s.upstream.slice(c.remote.length + 1)
          : s.branch
        checkName(target)
        const ref = `refs/heads/${target}`
        if (c.op === 'pull') {
          if (s.changes.some((f) => f.x !== '?')) throw Error('请先提交或储藏已跟踪文件的更改，再拉取')
          if (await operation()) throw Error('请先完成或中止进行中的合并、变基、拣选或还原')
          const mode = c.mode ?? 'ff'
          const output = await write(['fetch', '--progress', '--', c.remote, ref], network).catch((e: unknown) => {
            if (!/couldn't find remote ref/i.test(String(e))) throw e
            throw new Error(
              s.upstream
                ? `远程 ${c.remote} 上已经没有 ${target} 分支，可能已被删除。可以重新推送这个分支，或在分支菜单里改为跟踪其他分支。`
                : `${s.branch} 还没有上游分支，远程 ${c.remote} 上也没有同名分支。先推送这个分支（会同时设置上游），之后就能拉取。`,
            )
          })
          const step =
            mode === 'rebase'
              ? ['rebase', '--no-autostash', 'FETCH_HEAD']
              : ['merge', '--no-overwrite-ignore', mode === 'ff' ? '--ff-only' : '--no-edit', '--', 'FETCH_HEAD']
          return [output, await write(step)].join('\n')
        }
        return write(
          [
            'push',
            '--progress',
            ...(!s.upstream ? ['--set-upstream'] : []),
            '--',
            c.remote,
            `refs/heads/${s.branch}:${ref}`,
          ],
          network,
        )
      }
      case 'rewrite':
        return rewrite.rewrite(ctx, c.plan)
      case 'splitCommit':
        return rewrite.splitCommit(ctx, c)
      case 'undo':
        return undo.undo(ctx, c.id)
      case 'undoClear':
        return undo.undoClear(ctx)
      case 'ignore':
        return ignore(ctx, c.files, c.what)
      case 'resolveText':
        return resolveText(ctx, c)
      case 'trashRestore':
        return trash.trashRestore(ctx, c.id, c.files)
      case 'trashClear':
        return trash.trashClear(ctx)
      case 'pushTo':
        return pushTo(ctx, c)
      default:
        throw new Error('未知的 Git 操作')
    }
    }
  }
}
