import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import {
  command,
  type Command,
  type Status,
  type Commit,
  type Detail,
  type DetailFile,
  type Blob,
} from '../../shared/ipc'
import { run, redact, type Options } from './runner'
export { redact }

const lines = (s: string) => s.split('\n').filter(Boolean)
const records = (s: string) => s.split('\0').slice(0, -1)
const network = { progress: true }
/** Largest file shown as an image preview. */
const previewLimit = 8 * 1024 * 1024

/** Parses `%(upstream:track,nobracket)` ("ahead 2, behind 1", "gone" or ""). */
export function parseTrack(track: string) {
  return {
    ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
  }
}

function checkName(name: string) {
  if (/^[-+@]|[\s:~^?*[\\]|\.\.|@\{|^\.|\/$|\p{Cc}/u.test(name)) throw new Error('无效的分支或远程名称')
}

function checkUrl(url: string) {
  const withoutSshUser = url.replace(/^ssh:\/\/[^:@/\s]+@/i, 'ssh://')
  if (/^[-\s]|\p{Cc}|^[\w+.-]+::/u.test(url) || redact(withoutSshUser) !== withoutSshUser) {
    throw new Error('地址无效或含凭据，请使用凭据管理器')
  }
}

function checkPath(path: string) {
  if (
    /^[a-z]:/i.test(path) ||
    (process.platform === 'win32' && /[\\:]/.test(path)) ||
    path.split('/').some((part) => !part || part === '.' || part === '..' || /^\.git$/i.test(part))
  )
    throw new Error('无效的文件路径')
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
    outgoing: [],
    incoming: [],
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

/** Joins `--name-status -z` and `--numstat -z` output of the same diff by (new) path. */
export function parseDetailFiles(nameStatus: string, numstat: string): DetailFile[] {
  const stats = new Map<string, { added: number; removed: number }>()
  const n = records(numstat)
  for (let i = 0; i < n.length; i++) {
    const [added, removed, path] = n[i].split('\t')
    // Renames and copies leave the path empty and put old and new paths in the next two records.
    const target = path || n[(i += 2)]
    stats.set(target, {
      added: added === '-' ? -1 : Number(added),
      removed: removed === '-' ? -1 : Number(removed),
    })
  }
  const files: DetailFile[] = []
  const s = records(nameStatus)
  for (let i = 0; i < s.length; i++) {
    const status = s[i][0]
    const pair = status === 'R' || status === 'C'
    const oldPath = pair ? s[++i] : undefined
    const path = s[++i]
    files.push({
      path,
      ...(oldPath !== undefined && { oldPath }),
      status,
      ...(stats.get(path) ?? { added: 0, removed: 0 }),
    })
  }
  return files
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
  async init(path: string): Promise<void> {
    await this.run(path, ['init'])
  }
  async clone(url: string, emptyDir: string): Promise<void> {
    checkUrl(url)
    if ((await readdir(emptyDir)).length) throw new Error('克隆目标必须为空目录')
    await this.run(emptyDir, ['clone', '--progress', '--', url, '.'], network)
  }

  async execute(cwd: string, c: Command): Promise<Status | Commit[] | Detail | Blob | string> {
    c = command.parse(c)
    const git = (args: string[], opts?: Options) => this.run(cwd, args, opts)
    const write = async (args: string[], opts?: Options) => redact((await git(args, opts)).trim())
    const state = async () =>
      parseStatus(
        await git(['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all', '--renames']),
      )
    const hasHead = async () =>
      !!(await git(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowOne: true }))
    const diff = [
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      ...(c.op === 'diff' && c.context !== undefined ? [`-U${c.context}`] : []),
      ...(c.op === 'diff' && c.ignoreSpace ? ['--ignore-all-space'] : []),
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
    if ('name' in c) checkName(c.name)
    if ('url' in c) checkUrl(c.url)
    if ('remote' in c) checkName(c.remote)
    switch (c.op) {
      case 'status': {
        const s = await state()
        const refs = await git([
          'for-each-ref',
          '--format=%(refname)%00%(upstream:short)%00%(symref)%00%(upstream:track,nobracket)',
          'refs/heads',
          'refs/remotes',
        ])
        for (const line of lines(refs)) {
          const [ref, upstream, symbolic, track = ''] = line.split('\0')
          if (!symbolic)
            s.branches.push({
              name: ref.replace(/^refs\/(heads|remotes)\//, ''),
              remote: ref.startsWith('refs/remotes/'),
              upstream,
              ...parseTrack(track),
            })
        }
        if (s.upstream && s.head) {
          const range = async (spec: string) => {
            try {
              return lines(await git(['rev-list', '--max-count=500', spec, '--']))
            } catch {
              return [] // The upstream may be gone.
            }
          }
          s.outgoing = await range('@{upstream}..HEAD')
          s.incoming = await range('HEAD..@{upstream}')
        }
        for (const name of lines(await git(['remote']))) {
          checkName(name)
          s.remotes.push({ name, url: redact((await git(['remote', 'get-url', name])).trim()) })
        }
        const tags = await git([
          'for-each-ref',
          '--sort=-creatordate',
          '--format=%(refname)%00%(objectname)%00%(*objectname)',
          'refs/tags',
        ])
        for (const line of lines(tags)) {
          const [ref, object, peeled] = line.split('\0')
          s.tags.push({ name: ref.replace(/^refs\/tags\//, ''), hash: peeled || object })
        }
        if (await git(['rev-parse', '--verify', '--quiet', 'refs/stash'], { allowOne: true })) {
          const fields = records(await git(['stash', 'list', '-z', '--format=%gd%x00%H%x00%s%x00%cI']))
          for (let i = 0; i + 4 <= fields.length; i += 4) {
            const [ref, hash, message, date] = fields.slice(i, i + 4)
            const index = Number(/^stash@\{(\d+)\}$/.exec(ref)?.[1])
            if (Number.isInteger(index)) s.stashes.push({ index, hash, message: redact(message), date })
          }
        }
        return s
      }
      case 'history': {
        if (!(await hasHead())) return []
        const args = [
          'log',
          '--topo-order',
          '--branches',
          '--remotes',
          '--tags',
          '-z',
          '--decorate=short',
          '--format=%H%x00%P%x00%an%x00%aI%x00%cn%x00%cI%x00%s%x00%D',
          '-50',
          `--skip=${c.skip}`,
        ]
        if (c.query || c.author) args.push('-i', '--fixed-strings')
        if (c.query) args.push(`--grep=${c.query}`)
        if (c.author) args.push(`--author=${c.author}`)
        if (c.days) args.push(`--since=${c.days}.days.ago`)
        if (c.path) checkPath(c.path)
        const fields = records(await git([...args, 'HEAD', '--', ...(c.path ? [c.path] : [])])).map(redact)
        const commits: Commit[] = []
        for (let i = 0; i < fields.length; i += 8) {
          const [hash, parents, author, date, committer, committerDate, subject, refs] = fields.slice(i, i + 8)
          commits.push({
            hash,
            parents: parents.split(' ').filter(Boolean),
            author,
            date,
            committer,
            committerDate,
            subject,
            refs,
          })
        }
        return commits
      }
      case 'detail':
        return {
          message: redact((await git(['log', '-1', '--format=%B', c.hash, '--'])).trimEnd()),
          files: parseDetailFiles(
            await git([...show(c.hash), '--name-status', '-z', '--']),
            await git([...show(c.hash), '--numstat', '-z', '--']),
          ),
        }
      case 'diff': {
        checkPath(c.path)
        if (c.side === 'commit') {
          if (!c.hash) throw new Error('缺少提交哈希')
          return redact(await git([...show(c.hash), '--', c.path]))
        }
        if (c.side === 'work' && (await state()).changes.some((f) => f.path === c.path && f.x === '?')) {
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
    if (s.changes.some((f) => f.conflict) && c.op !== 'stage')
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
        return write([...args, '--pathspec-from-file=-', '--pathspec-file-nul'], {
          input: [...paths].join('\0') + '\0',
        })
      }
      case 'commit':
        if (!c.message.trim()) throw new Error('提交信息不能为空')
        if (c.amend && !(await hasHead())) throw new Error('还没有可修改的提交')
        return write(['commit', ...(c.amend ? ['--amend'] : []), '-F', '-'], { input: c.message })
      case 'undoCommit': {
        if (s.head !== c.hash) throw new Error('最新提交已变化，请刷新')
        const [, ...parents] = (await git(['rev-list', '--parents', '-n', '1', c.hash])).trim().split(' ')
        if (!parents.length) throw new Error('首个提交无法撤销')
        if (parents.length > 1) throw new Error('合并提交不支持撤销')
        if ((await git(['branch', '-r', '--contains', c.hash])).trim())
          throw new Error('该提交已推送到远程，不能撤销')
        return write(['reset', '--soft', parents[0]])
      }
      case 'stashPush': {
        const relevant = c.untracked ? s.changes : s.changes.filter((f) => f.x !== '?')
        if (!relevant.length) throw new Error('没有可储藏的更改')
        const message = c.message?.trim()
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
        if (lines(await git(['tag', '-l', '--', c.name])).length)
          throw new Error('标签已存在')
        return message
          ? write(['tag', '-a', '-F', '-', c.name, c.hash], { input: message })
          : write(['tag', c.name, c.hash])
      }
      case 'tagDelete':
        if (!lines(await git(['tag', '-l', '--', c.name])).includes(c.name)) throw new Error('标签不存在')
        return write(['tag', '-d', c.name])
      case 'pushTag':
        if (!lines(await git(['tag', '-l', '--', c.name])).includes(c.name)) throw new Error('标签不存在')
        return write(
          ['push', '--progress', '--', c.remote, `refs/tags/${c.name}:refs/tags/${c.name}`],
          network,
        )
      case 'create':
        return write(['switch', '-c', c.name])
      case 'switch':
        return write(['switch', '--no-overwrite-ignore', '--no-guess', '--', c.name])
      case 'rename':
        checkName(c.next)
        return write(['branch', '-m', '--', c.name, c.next])
      case 'delete':
        return write(['branch', '-d', '--', c.name])
      case 'track':
        return write(['switch', '--no-overwrite-ignore', '--track', '--', `refs/remotes/${c.name}`])
      case 'merge': {
        if (s.changes.length) throw Error('合并前请先处理本地更改')
        const candidates = [`refs/heads/${c.name}`, `refs/remotes/${c.name}`]
        const refs = lines(await git(['for-each-ref', '--format=%(refname)', ...candidates])).filter(
          (ref) => candidates.includes(ref),
        )
        if (refs.length !== 1) throw new Error('分支不存在或本地与远程分支重名')
        return write(['merge', '--no-overwrite-ignore', '--no-edit', '--', refs[0]])
      }
      case 'addRemote':
        return write(['remote', 'add', c.name, c.url])
      case 'editRemote':
        return write(['remote', 'set-url', c.name, c.url])
      case 'removeRemote':
        return write(['remote', 'remove', c.name])
      case 'fetch':
        return write(['fetch', '--no-prune', '--progress', '--', c.remote], network)
      case 'pull':
      case 'push': {
        if (s.detached) throw new Error('请先切换到本地分支')
        const target = s.upstream.startsWith(`${c.remote}/`)
          ? s.upstream.slice(c.remote.length + 1)
          : s.branch
        checkName(target)
        const ref = `refs/heads/${target}`
        if (c.op === 'pull') {
          if (s.changes.length) throw Error('请先提交或移走本地更改，再拉取')
          const output = await write(['fetch', '--progress', '--', c.remote, ref], network)
          return [
            output,
            await write(['merge', '--no-overwrite-ignore', '--ff-only', '--', 'FETCH_HEAD']),
          ].join('\n')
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
    }
  }
}
