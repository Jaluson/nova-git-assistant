// What an external agent can do. Every Git command goes through `runGit`, as the window's own do: the same checks,
// locks, operation log and questions. What destroys work (discard, reset, rebase, delete, force push) is not offered.
import { isAbsolute, resolve } from 'node:path'
import { app } from 'electron'
import { z } from 'zod'
import { DECLINED } from '../../shared/ask'
import type { Command, Repo, Result } from '../../shared/ipc'
import { store, win } from '../context'
import { redact, unsent, upstreamRemote } from '../git'
import { runGit } from '../ipc/run'
import { samePath } from '../platform'
import { showWindow } from '../show'
import type { Service, Tool } from './protocol'

/** The longest text one answer carries. */
const TEXT_LIMIT = 200_000

type Run = <C extends Command>(c: C) => Promise<Result<C>>
type Spec = {
  description: string
  write?: boolean
  /** Talks to a remote. */
  network?: boolean
  input: z.ZodObject
  run: (args: never) => Promise<unknown>
}

function find(wanted: string): Repo {
  const { repos } = store.value
  const exact = repos.find((r) => r.id === wanted) ?? (isAbsolute(wanted) ? repos.find((r) => samePath(r.path, resolve(wanted))) : undefined)
  if (exact) return exact
  const named = repos.filter((r) => r.name === wanted)
  if (named.length === 1) return named[0]!
  throw Error(named.length ? `Several repositories are named ${wanted}; use the id or path` : `No such repository: ${wanted}. See list_repositories.`)
}

const repo = z.string().min(1).describe('Repository id, name or absolute path, as list_repositories gives them')
const files = z.array(z.string().min(1)).min(1).describe('Paths relative to the repository root, as repo_status gives them')

/** A tool on one repository. */
function on<T extends z.ZodRawShape>(
  description: string,
  shape: T,
  run: (args: z.infer<z.ZodObject<T>>, git: Run, found: Repo) => Promise<unknown>,
  flags: { write?: boolean; network?: boolean } = {},
): Spec {
  return {
    description,
    ...flags,
    input: z.strictObject({ repo, ...shape }),
    run: async (args: { repo: string } & z.infer<z.ZodObject<T>>) => {
      const found = find(args.repo)
      const git = ((c: Command) => runGit(found.id, c, true)) as Run
      try {
        return await run(args, git, found)
      } finally {
        // The window reads this repository again, whether or not it is watched; a failed write may have got part-way.
        if (flags.write && !win.isDestroyed()) win.webContents.send('changed', found.id)
      }
    },
  }
}

/** A full hash for an abbreviated one or a ref. */
const fullHash = async (git: Run, rev: string) => (await git({ op: 'commitInfo', rev })).hash

async function remoteOf(git: Run, remote: string | undefined) {
  if (remote) return remote
  const status = await git({ op: 'status' })
  const found = upstreamRemote(status.upstream, status.remotes.map((r) => r.name))
  if (!found) throw Error('This repository has no remote')
  return found
}

const specs: Record<string, Spec> = {
  list_repositories: {
    description: 'Lists the repositories added to Nova-Git.',
    input: z.strictObject({}),
    run: async () => store.value.repos.map(({ id, name, path, group }) => ({ id, name, path, group })),
  },
  repo_status: on('Branch, upstream, ahead/behind, operation in progress and changed files.', {}, async (_, git) => {
    const s = await git({ op: 'status' })
    const { branch, detached, head, upstream, ahead, behind, operation, changes, stashes } = s
    return { branch, detached, head, upstream, ahead, behind, operation, changes, stashes }
  }),
  git_branches: on('Local and remote branches, remotes and worktrees.', {}, (_, git) => git({ op: 'refs' })),
  git_log: on(
    'Commits, newest first, 50 per page.',
    {
      skip: z.int().min(0).optional(),
      query: z.string().max(256).optional().describe('Text the commit message contains'),
      author: z.string().max(256).optional(),
      path: z.string().max(4096).optional().describe('Only commits that changed this path'),
      current: z.boolean().optional().describe('Only the current branch instead of all refs'),
    },
    ({ skip = 0, query = '', author, path, current }, git) => git({ op: 'history', skip, query, author, path, current }),
  ),
  git_show: on('Message and changed files of one commit.', { rev: z.string().describe('Commit hash') }, async ({ rev }, git) => {
    const hash = await fullHash(git, rev)
    return { hash, ...(await git({ op: 'detail', hash })) }
  }),
  git_diff: on(
    'Diff of one file. Files that usually hold secrets, and lock files, are refused.',
    {
      path: z.string().min(1),
      side: z.enum(['work', 'index', 'commit']).describe('work: unstaged; index: staged; commit: what `rev` changed'),
      rev: z.string().optional().describe('Commit hash, for side "commit"'),
    },
    async ({ path, side, rev }, git) => {
      const hash = side === 'commit' && rev ? await fullHash(git, rev) : undefined
      if (side === 'commit' && !hash) throw Error('side "commit" needs rev')
      // Only a file of the change list: a folder would bring in every file below it.
      const list = hash ? (await git({ op: 'detail', hash })).files : (await git({ op: 'status' })).changes
      const file = list.find((f) => f.path === path)
      if (!file) throw Error(`${path} is not among the changed files`)
      if (unsent(path) || (file.oldPath && unsent(file.oldPath))) throw Error('The content of this file is not shared with agents')
      return git({ op: 'diff', path, side, hash })
    },
  ),
  git_compare: on(
    'Commits on each side of two branches since they split, and the files changed on `head`.',
    { base: z.string().min(1), head: z.string().min(1) },
    ({ base, head }, git) => git({ op: 'compare', base, head }),
  ),

  git_stage: on('Stages files.', { files }, ({ files }, git) => git({ op: 'stage', files: files as [string, ...string[]] }), { write: true }),
  git_unstage: on('Unstages files; their content stays.', { files }, ({ files }, git) => git({ op: 'unstage', files: files as [string, ...string[]] }), {
    write: true,
  }),
  git_commit: on('Commits what is staged.', { message: z.string().min(1).max(4096) }, ({ message }, git) => git({ op: 'commit', message }), {
    write: true,
  }),
  git_create_branch: on(
    'Creates a branch and switches to it.',
    { name: z.string().min(1), from: z.string().min(1).optional() },
    ({ name, from }, git) => git({ op: 'create', name, from }),
    { write: true },
  ),
  git_switch: on(
    'Switches to a local branch. With `stash`, uncommitted changes are stashed first and stay in the stash list.',
    { branch: z.string().min(1), stash: z.boolean().optional() },
    ({ branch, stash }, git) => git({ op: 'switch', name: branch, stash }),
    { write: true },
  ),
  git_stash: on(
    'Stashes uncommitted changes.',
    { message: z.string().max(4096).optional(), untracked: z.boolean().optional().describe('Also untracked files') },
    ({ message, untracked = false }, git) => git({ op: 'stashPush', message, untracked }),
    { write: true },
  ),
  git_fetch: on(
    'Fetches from a remote (default: the upstream one).',
    { remote: z.string().min(1).optional() },
    async ({ remote }, git) => git({ op: 'fetch', remote: await remoteOf(git, remote) }),
    { write: true, network: true },
  ),
  git_pull: on(
    'Pulls the current branch, the way set in Nova-Git (fast-forward only, merge or rebase).',
    { remote: z.string().min(1).optional() },
    async ({ remote }, git) => git({ op: 'pull', remote: await remoteOf(git, remote), mode: store.value.prefs.pullMode }),
    { write: true, network: true },
  ),
  git_push: on(
    'Pushes the current branch. The user has to confirm it in Nova-Git, so the call waits for them. Never forces.',
    { remote: z.string().min(1).optional() },
    async ({ remote }, git) => {
      const name = await remoteOf(git, remote)
      // The question is on the window, which may be in the tray.
      showWindow()
      return git({ op: 'push', remote: name })
    },
    { write: true, network: true },
  ),
}

const offered = (spec: Spec) => store.value.prefs.mcp && (!spec.write || store.value.prefs.mcpWrite)

export const service: Service = {
  get info() {
    return { name: 'nova-git', version: app.getVersion() }
  },
  instructions:
    'Git repositories the user added to the Nova-Git app. Start with list_repositories. Changing tools appear only when the user allowed them in the app settings.',
  tools: () =>
    Object.entries(specs)
      .filter(([, spec]) => offered(spec))
      .map(([name, spec]): Tool => ({
        name,
        description: spec.description,
        inputSchema: z.toJSONSchema(spec.input, { io: 'input' }) as Record<string, unknown>,
        annotations: { readOnlyHint: !spec.write, destructiveHint: false, openWorldHint: !!spec.network },
      })),
  async call(name, args) {
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined
    if (!spec) return undefined
    try {
      if (!offered(spec)) throw Error('The user has not allowed agents to change repositories (Nova-Git settings, AI)')
      const parsed = spec.input.safeParse(args)
      if (!parsed.success) throw Error(z.prettifyError(parsed.error))
      const value = await spec.run(parsed.data as never)
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      return { text: text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) + '\n[truncated]' : text || 'Done' }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      return { text: message === DECLINED ? 'The user declined this in Nova-Git' : redact(message).slice(0, 6000), error: true }
    }
  },
}
