import { z } from 'zod'
const text = z
  .string()
  .min(1)
  .max(4096)
  .refine((v) => !v.includes('\0'))
const hash = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const files = z.array(text).nonempty().max(5000)
export const command = z.discriminatedUnion('op', [
  z.object({ op: z.literal('status') }),
  z.object({
    op: z.literal('history'),
    skip: z.int().min(0),
    query: z.string().max(256),
    author: z.string().max(256).optional(),
    path: z.string().max(4096).optional(),
    /** Days back from now; 0 or absent means no limit. */
    days: z.int().min(0).max(36500).optional(),
  }),
  z.object({ op: z.literal('detail'), hash }),
  z.object({
    op: z.literal('diff'),
    path: text,
    side: z.enum(['work', 'index', 'commit']),
    hash: hash.optional(),
    /** Unchanged lines around each change (git -U). */
    context: z.int().min(0).max(100000).optional(),
    ignoreSpace: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('blob'),
    path: text,
    oldPath: text.optional(),
    side: z.enum(['work', 'index', 'commit']),
    hash: hash.optional(),
  }),
  z.object({ op: z.enum(['stage', 'unstage', 'discard']), files }),
  z.object({ op: z.literal('commit'), message: text, amend: z.boolean().optional() }),
  z.object({ op: z.literal('undoCommit'), hash }),
  z.object({
    op: z.literal('stashPush'),
    message: z.string().max(4096).optional(),
    untracked: z.boolean(),
  }),
  z.object({
    op: z.enum(['stashApply', 'stashPop', 'stashDrop']),
    index: z.int().min(0).max(100000),
    hash,
  }),
  z.object({ op: z.literal('tagCreate'), name: text, hash, message: z.string().max(4096).optional() }),
  z.object({ op: z.literal('tagDelete'), name: text }),
  z.object({ op: z.literal('pushTag'), remote: text, name: text }),
  z.object({ op: z.enum(['create', 'switch', 'delete', 'merge', 'track']), name: text }),
  z.object({ op: z.literal('rename'), name: text, next: text }),
  z.object({ op: z.enum(['addRemote', 'editRemote']), name: text, url: text }),
  z.object({ op: z.literal('removeRemote'), name: text }),
  z.object({ op: z.enum(['push', 'pull', 'fetch']), remote: text }),
])
export type Command = z.infer<typeof command>
export type Change = { path: string; oldPath?: string; x: string; y: string; conflict: boolean }
export type Status = {
  head?: string
  branch: string
  detached: boolean
  upstream: string
  ahead: number
  behind: number
  changes: Change[]
  branches: { name: string; remote: boolean; upstream: string; ahead: number; behind: number }[]
  /** Commits on HEAD the upstream lacks, and upstream commits HEAD lacks (at most 500 each). */
  outgoing: string[]
  incoming: string[]
  remotes: { name: string; url: string }[]
  stashes: { index: number; hash: string; message: string; date: string }[]
  tags: { name: string; hash: string }[]
}
export type Commit = {
  hash: string
  parents: string[]
  author: string
  date: string
  committer: string
  committerDate: string
  subject: string
  refs: string
}
export type DetailFile = {
  path: string
  oldPath?: string
  /** name-status letter: A M D R C T */
  status: string
  /** -1 for binary files */
  added: number
  removed: number
}
export type Detail = { message: string; files: DetailFile[] }
/** Base64 file contents before and after a change; absent when that side has no file or is too big. */
export type Blob = { before?: string; after?: string }
export type Output = { status: Status; history: Commit[]; detail: Detail; diff: string; blob: Blob }
export type Result<C extends Command> = C['op'] extends keyof Output ? Output[C['op']] : string
const preferenceFields = {
  theme: z.enum(['system', 'light', 'dark']),
  font: z.int().min(12).max(18),
  left: z.int().min(0).max(500),
  middle: z.int().min(0).max(900),
  accent: z.enum(['violet', 'blue', 'green', 'orange']),
  density: z.enum(['comfortable', 'compact']),
  wrap: z.boolean(),
  split: z.boolean(),
}
/** Stored preferences. Fields added after the first release default, so older config files still load. */
export const preferences = z.strictObject({
  ...preferenceFields,
  accent: preferenceFields.accent.default('violet'),
  density: preferenceFields.density.default('comfortable'),
  wrap: preferenceFields.wrap.default(false),
  split: preferenceFields.split.default(false),
})
/** A preference update: only the fields sent. (A partial of `preferences` would fill in its defaults.) */
export const preferenceUpdate = z.strictObject(preferenceFields).partial()
export const config = z.object({
  prefs: preferences,
  git: z.string(),
  repos: z.array(z.object({ id: text, path: text, name: text, star: z.boolean() })),
  width: z.int(),
  height: z.int(),
})
export type Settings = z.infer<typeof config>
export type Prefs = Settings['prefs']
export type Repo = Settings['repos'][number]
export const action = z.discriminatedUnion('op', [
  z.object({ op: z.enum(['load', 'chooseGit', 'resetGit', 'add', 'init']) }),
  z.object({ op: z.literal('clone'), url: text }),
  z.object({ op: z.enum(['visit', 'star', 'forget', 'locate', 'open']), id: text }),
  z.object({ op: z.literal('prefs'), prefs: preferenceUpdate }),
  z.object({ op: z.literal('revealFile'), id: text, path: text }),
])
export type Action = z.infer<typeof action>
export type State = Settings & { version: string; warning: string }
export interface API {
  windowControl: (op: 'minimize' | 'toggleMaximize' | 'close') => Promise<void>
  isMaximized: () => Promise<boolean>
  onMaximized: (fn: (maximized: boolean) => void) => () => void
  manage: (a: Action) => Promise<State>
  run: <C extends Command>(id: string, c: C) => Promise<Result<C>>
  cancel: (id: string) => Promise<void>
  progress: (fn: (id: string, line: string) => void) => () => void
  onShortcut: (fn: (name: 'refresh') => void) => () => void
}
declare global {
  interface Window {
    nova: API
  }
}
