import { z } from 'zod'
import type { AiProgress, AiReply, AiRequest } from './ai'
import { defaultLangPrefs } from './defaults'

const text = z
  .string()
  .min(1)
  .max(4096)
  .refine((v) => !v.includes('\0'))
const hash = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const files = z.array(text).nonempty().max(5000)
/** An entry of the operation log or of the discarded changes. */
const recordId = z.string().regex(/^\d{1,20}$/)
/** Set by the main process only, once the user agreed that files too big to keep cannot be brought back. */
const lossy = z.boolean().optional()
/** What an in-repository rewrite does to one commit of its range (see `rewrite`). */
export const rewriteAction = z.enum(['pick', 'reword', 'squash', 'fixup', 'drop'])
/**
 * A rewrite of the current branch's commits `base..head`, in the new order (oldest first). `steps`
 * must name every commit of the range exactly once. `message` is the new message of a `reword`, or the message of
 * the commit a `squash` run folds into (the first commit before it that is not squashed or fixed up).
 */
export const rewritePlan = z.object({
  base: hash,
  head: hash,
  steps: z
    .array(z.object({ hash, action: rewriteAction, message: z.string().min(1).max(65536).optional() }))
    .min(1)
    .max(300),
})
export type RewritePlan = z.infer<typeof rewritePlan>
export type RewriteAction = z.infer<typeof rewriteAction>
/** An operation whose conflicts can be worked out before it runs (`predict`). */
export const prediction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cherryPick'), hash, mainline: z.int().min(1).max(8).optional() }),
  z.object({ kind: z.literal('revert'), hash, mainline: z.int().min(1).max(8).optional() }),
  /** Merging a branch (name as in the branch list) into HEAD. */
  z.object({ kind: z.literal('merge'), name: text }),
  /** Rebasing the current branch onto a branch, tag or commit. */
  z.object({ kind: z.literal('rebase'), onto: text }),
  z.object({ kind: z.literal('rewrite'), plan: rewritePlan }),
])
export const command = z.discriminatedUnion('op', [
  /**
   * The full status. Branch, tag, stash, remote and worktree lists may come from a short-lived cache
   * when `cached`; any write or change under .git clears it. Without it everything is read again.
   */
  z.object({ op: z.literal('status'), cached: z.boolean().optional() }),
  /**
   * Branches, remotes and worktrees only, for showing a repository's branch tree without opening it. No working
   * tree scan. `cached` may use the same short-lived cache as `status`.
   */
  z.object({ op: z.literal('refs'), cached: z.boolean().optional() }),
  /** Turns Git's own speedups for large working trees on or off in this repository's config. */
  z.object({ op: z.literal('speedup'), enable: z.boolean() }),
  /** One cheap status read for lists of many repositories: branch, tracking and change counts. */
  z.object({ op: z.literal('summary') }),
  /**
   * Added and removed line counts of the unstaged (`work`) and staged (`index`) change lists. Read-only; untracked
   * files have none. A side passed as false is not read at all, so the caller skips it when it has no changes or
   * the list is too large to count.
   */
  z.object({ op: z.literal('lineStats'), work: z.boolean(), index: z.boolean() }),
  z.object({
    op: z.literal('history'),
    skip: z.int().min(0),
    query: z.string().max(256),
    author: z.string().max(256).optional(),
    path: z.string().max(4096).optional(),
    /** Days back from now; 0 or absent means no limit. */
    days: z.int().min(0).max(36500).optional(),
    /** First and last day committed on, local time, both included. */
    since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** Only commits reachable from HEAD, instead of every branch, remote and tag. */
    current: z.boolean().optional(),
    /** Only commits reachable from these branches (names as in the branch list), instead of every ref. */
    refs: z.array(text).max(50).optional(),
    /**
     * What `query` is matched against: the message (default), the author, or the code a commit adds or removes
     * (`-S`, or `-G` when `regex`). A query shaped like a hash is also looked up as one by the caller (`commitInfo`).
     */
    scope: z.enum(['message', 'author', 'code']).optional(),
    /** `query` is a regular expression (POSIX extended), not plain text. */
    regex: z.boolean().optional(),
    caseSensitive: z.boolean().optional(),
    /** Newest committed first, for merging with other repositories' lists, instead of branch by branch. */
    byDate: z.boolean().optional(),
    /** Follow only the first parent of merges. */
    firstParent: z.boolean().optional(),
    /** Branches (names as in the branch list) left out when every ref is shown. */
    hidden: z.array(text).max(500).optional(),
  }),
  z.object({ op: z.literal('detail'), hash }),
  /** Branches, remote branches and tags that contain a commit (at most 200 of each). Local only. */
  z.object({ op: z.literal('contains'), hash }),
  /**
   * Commits that changed one file, newest first, 50 per page; `follow` tracks it across renames. Read from HEAD, or from
   * `hash` when that commit is not in the history of HEAD.
   */
  z.object({ op: z.literal('fileHistory'), path: text, skip: z.int().min(0), follow: z.boolean(), hash: hash.optional() }),
  /**
   * How lines `from`–`to` (1-based, inclusive) of a file at `hash` (default: the working tree file, whose uncommitted
   * lines have no history) came to be (`git log -L`).
   */
  z.object({
    op: z.literal('lineHistory'),
    path: text,
    from: z.int().min(1).max(1000000),
    to: z.int().min(1).max(1000000),
    hash: hash.optional(),
  }),
  /**
   * Who last changed each line of a file at `hash` (default: the working tree file). `moves` follows lines moved
   * or copied within and across files (-M -C); `ignore` lists commits to look through, such as reformatting.
   */
  z.object({
    op: z.literal('blame'),
    path: text,
    hash: hash.optional(),
    ignore: z.array(hash).max(100).optional(),
    moves: z.boolean(),
  }),
  /** Files changed from commit `from` to commit `to` (or the working tree), and the commits between (`from..to`). */
  z.object({ op: z.literal('compareRange'), from: hash, to: z.union([hash, z.literal('work')]) }),
  /** Diff of one file from commit `from` to commit `to` (or the working tree). */
  z.object({
    op: z.literal('rangeFileDiff'),
    from: hash,
    to: z.union([hash, z.literal('work')]),
    path: text,
    oldPath: text.optional(),
    context: z.int().min(0).max(100000).optional(),
    ignoreSpace: z.boolean().optional(),
  }),
  /** `git range-diff base before after`: how each commit changed in a rewrite. Raw text, parsed by the page. */
  z.object({ op: z.literal('rangeDiff'), base: hash, before: hash, after: hash }),
  /** Works out, without touching the working tree or any ref, whether an operation would conflict. */
  z.object({ op: z.literal('predict'), what: prediction }),
  /** The commits a rewrite would make, and whether it can run in the object store (`memory`) or needs a rebase. */
  z.object({ op: z.literal('rewritePreview'), plan: rewritePlan }),
  /** The operation log: ref moves made by this app's writes, newest first. */
  z.object({ op: z.literal('undoLog') }),
  /** One conflicted file, block by block, or why it can only be resolved as a whole. */
  z.object({ op: z.literal('conflict'), path: text }),
  /** Discarded changes that can be restored, newest first. */
  z.object({ op: z.literal('trashLog') }),
  /** What restoring one file of a discarded change would do to the file as it is now. */
  z.object({ op: z.literal('trashDiff'), id: recordId, path: text }),
  /** Commits only the reflog still knows. */
  z.object({ op: z.literal('lostCommits') }),
  /** Commits per day, people and often changed files of the current branch. */
  z.object({ op: z.literal('insights') }),
  /** How often each local and remote branch was committed to lately. */
  z.object({ op: z.literal('beats') }),
  /** People of the latest commits, to pick a co-author from. */
  /** `self` keeps the user's own address and reads every branch: for filtering by author, not for co-authors. */
  z.object({ op: z.literal('authors'), self: z.boolean().optional() }),
  /** One commit by (abbreviated) hash, for parents and hashes that are not in the loaded page, or by a full ref. */
  z.object({ op: z.literal('commitInfo'), rev: text.regex(/^(?:[0-9a-fA-F]{4,64}|refs\/(?:heads|remotes|tags)\/.+)$/) }),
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
  z.object({ op: z.enum(['stage', 'unstage']), files }),
  z.object({ op: z.literal('discard'), files, lossy }),
  /** Adds a rule for untracked files to the .gitignore at the top: each file, its extension, or its folder. */
  z.object({ op: z.literal('ignore'), files, what: z.enum(['file', 'extension', 'folder']) }),
  /** Line-level stage, unstage or discard inside one hunk of the default (3 line) diff. */
  z.object({
    op: z.literal('patch'),
    path: text,
    mode: z.enum(['stage', 'unstage', 'discard']),
    hunk: z.int().min(0).max(100000),
    from: z.int().min(0).max(1000000),
    to: z.int().min(0).max(1000000),
    header: z.string().max(512),
    lossy,
  }),
  z.object({ op: z.enum(['resolveOurs', 'resolveTheirs']), files, lossy }),
  /** Saves the resolved text of a conflicted file and stages it. `fingerprint` comes from `conflict`. */
  z.object({
    op: z.literal('resolveText'),
    path: text,
    text: z.string().max(16 * 1024 * 1024),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  /** Puts discarded files back (all of the entry's, or only `files`). */
  z.object({ op: z.literal('trashRestore'), id: recordId, files: files.optional() }),
  /** Forgets all discarded changes. The main process confirms first. */
  z.object({ op: z.literal('trashClear') }),
  /** Aborts the merge, rebase, cherry-pick or revert in progress. */
  z.object({ op: z.literal('abort'), lossy }),
  /** Carries on with the rebase, merge, cherry-pick or revert in progress once conflicts are resolved. */
  z.object({ op: z.literal('continue') }),
  z.object({ op: z.literal('setIdentity'), name: text, email: text }),
  /** `mainline` (1 = first parent) is required to pick or revert a merge commit. */
  z.object({ op: z.enum(['cherryPick', 'revert']), hash, mainline: z.int().min(1).max(8).optional() }),
  /** Checks a commit out with a detached HEAD. */
  z.object({ op: z.literal('checkout'), hash }),
  /**
   * Replays the current branch's commits on top of a branch, tag or commit (git rebase). The main process
   * confirms first; conflicts leave the rebase in progress, to continue or abort from the workspace.
   */
  z.object({ op: z.literal('rebase'), onto: text }),
  /**
   * Moves the current branch back to one of its own commits, keeping every change (`soft`: staged; `mixed`: unstaged).
   * Only commits no remote has can be left behind, and never a hard reset.
   */
  z.object({ op: z.literal('resetTo'), hash, mode: z.enum(['soft', 'mixed', 'hard']), lossy }),
  /** Makes a local branch track a remote branch ("origin/feature"). */
  z.object({ op: z.literal('setUpstream'), name: text, upstream: text }),
  z.object({ op: z.literal('unsetUpstream'), name: text }),
  z.object({ op: z.literal('renameRemote'), name: text, next: text }),
  z.object({ op: z.literal('stashBranch'), name: text, index: z.int().min(0).max(100000), hash }),
  z.object({ op: z.literal('pruneMerged'), names: z.array(text).nonempty().max(500) }),
  z.object({ op: z.literal('commit'), message: text, amend: z.boolean().optional() }),
  z.object({ op: z.literal('undoCommit'), hash }),
  /**
   * Rewrites the current branch's commits by `plan`. Runs in the object store when nothing conflicts
   * (the working tree is left alone when the final files are the same); otherwise as a rebase that stops at the
   * conflict. Other local branches pointing into the range move with it. The main process confirms first.
   */
  z.object({ op: z.literal('rewrite'), plan: rewritePlan }),
  /** Splits a commit of the current branch into one commit per group, in order; every file once. */
  z.object({
    op: z.literal('splitCommit'),
    hash,
    head: hash,
    groups: z
      .array(z.object({ files: z.array(text).min(1).max(5000), message: z.string().min(1).max(65536) }))
      .min(2)
      .max(20),
  }),
  /** Puts the refs of one operation log entry back as they were before it. Recorded itself, so it can be undone. */
  z.object({ op: z.literal('undo'), id: recordId }),
  /** Forgets the whole operation log. The main process confirms first. */
  z.object({ op: z.literal('undoClear') }),
  /** Pushes `branch` on `remote` up to commit `hash` only (a fast-forward; never forced). */
  z.object({ op: z.literal('pushTo'), remote: text, hash, branch: text }),
  z.object({
    op: z.literal('stashPush'),
    message: z.string().max(4096).optional(),
    untracked: z.boolean(),
    /** Only these files; `untracked` is then worked out from them. */
    files: files.optional(),
  }),
  z.object({
    op: z.enum(['stashApply', 'stashPop', 'stashDrop']),
    index: z.int().min(0).max(100000),
    hash,
  }),
  z.object({ op: z.literal('tagCreate'), name: text, hash, message: z.string().max(4096).optional() }),
  z.object({ op: z.literal('tagDelete'), name: text }),
  z.object({ op: z.literal('pushTag'), remote: text, name: text }),
  /** The tags pointing at one commit, with the message of annotated ones. Local only. */
  z.object({ op: z.literal('tagInfo'), hash }),
  /** Which of these tags the remote has and where they point (`git ls-remote`; talks to the remote). */
  z.object({ op: z.literal('remoteTags'), remote: text, names: z.array(text).min(1).max(5000) }),
  /**
   * Deletes a tag on its remote. The main process confirms first, and Git refuses when the remote tag has moved
   * since it was read (--force-with-lease), so a tag someone else just changed is never deleted unseen.
   */
  z.object({ op: z.literal('tagDeleteRemote'), remote: text, name: text }),
  /** Switches branch; `stash` first stashes every change (untracked files too) and leaves it in the stash list. */
  /** `as` names the new local branch for a remote branch whose own name is taken locally. */
  z.object({ op: z.enum(['switch', 'track']), name: text, stash: z.boolean().optional(), as: text.optional() }),
  z.object({ op: z.literal('delete'), name: text, force: z.boolean().optional() }),
  /**
   * Merges a branch into the current one. Without `pick`, the whole branch (git merge). With `pick`, only the
   * `ticked` commits are applied, oldest first, with cherry-pick; the rest stay out. `shown` are the commits the
   * user saw in the list (`mergeCandidates`); the merge is refused when the branch has commits not among them.
   * Ticking every commit not already applied is the same as the whole merge.
   */
  z.object({
    op: z.literal('merge'),
    name: text,
    pick: z.object({ shown: z.array(hash).max(300), ticked: z.array(hash).max(300) }).optional(),
  }),
  /**
   * Pushes a local branch to a remote: to its upstream there, else to the same name (which then
   * becomes its upstream). `force` overwrites the remote branch only if it is still where this
   * repository last saw it (--force-with-lease), so commits pushed by others are never lost unseen.
   */
  z.object({ op: z.literal('pushBranch'), name: text, remote: text, force: z.boolean().optional() }),
  /**
   * A new linked worktree at `path` (absolute; missing or an empty folder) with `branch` checked out.
   * With `create`, the branch is new and starts at `from` (default HEAD).
   */
  z.object({
    op: z.literal('worktreeAdd'),
    path: text,
    branch: text,
    create: z.boolean(),
    from: text.optional(),
  }),
  /** Removes a linked worktree and its folder; the main process confirms first and decides on --force. */
  z.object({ op: z.literal('worktreeRemove'), path: text, force: z.boolean().optional() }),
  /** Forgets worktrees whose folders are gone. */
  z.object({ op: z.literal('worktreePrune') }),
  /** Locks a linked worktree so it is neither pruned nor removed; `reason` is kept with the lock. */
  z.object({ op: z.literal('worktreeLock'), path: text, reason: z.string().max(256).optional() }),
  z.object({ op: z.literal('worktreeUnlock'), path: text }),
  /** Moves a linked worktree's folder to `to` (absolute; missing or an empty folder). */
  z.object({ op: z.literal('worktreeMove'), path: text, to: text }),
  /**
   * Repairs the links between the repository and its worktrees. With `path`, a worktree whose folder was
   * moved by hand to that absolute path is found again.
   */
  z.object({ op: z.literal('worktreeRepair'), path: text.optional() }),
  /** Deletes a branch on its remote, named as in the remote branch list ("origin/feature"). */
  z.object({ op: z.literal('deleteRemoteBranch'), name: text }),
  /** Commits on each side of two branches since they split, and the files changed on `head` since then. */
  z.object({ op: z.literal('compare'), base: text, head: text }),
  /** Commits a merge of this branch into HEAD would bring in, for choosing which to merge. */
  z.object({ op: z.literal('mergeCandidates'), name: text }),
  /**
   * Commits of the local and remote branches that HEAD lacks, newest first, without merge commits and without those
   * whose change HEAD already has. `hidden` branches (names as in the branch list) are left out.
   */
  z.object({ op: z.literal('unmergedCommits'), hidden: z.array(text).max(500).optional() }),
  /** What became of the commits marked to stay out of merges. A hash that names no commit any more is not answered. */
  z.object({ op: z.literal('markedCommits'), hashes: z.array(hash).max(10000) }),
  /**
   * Hashes of the commits only these branches have (names as in the branch list): neither HEAD nor any other branch
   * reaches them. A local branch and its upstream of the same name count as one branch. At most 5000.
   */
  z.object({ op: z.literal('branchOnlyCommits'), branches: z.array(text).max(500) }),
  /** Diff of one file between where two branches split and `head` (git diff base...head). */
  z.object({
    op: z.literal('compareDiff'),
    base: text,
    head: text,
    path: text,
    context: z.int().min(0).max(100000).optional(),
    ignoreSpace: z.boolean().optional(),
  }),
  /**
   * Deletes local branches with `git branch -d` (merged ones only). The current branch and branches
   * checked out in another worktree are skipped; the answer says which branches were not deleted.
   */
  z.object({ op: z.literal('deleteBranches'), names: z.array(text).min(1).max(50), force: z.boolean().optional() }),
  z.object({ op: z.literal('create'), name: text, from: text.optional() }),
  z.object({ op: z.literal('rename'), name: text, next: text }),
  z.object({ op: z.enum(['addRemote', 'editRemote']), name: text, url: text }),
  z.object({ op: z.literal('removeRemote'), name: text }),
  z.object({ op: z.literal('push'), remote: text }),
  /** ff only fast-forwards; merge may create a merge commit; rebase replays local commits on the upstream. */
  z.object({ op: z.literal('pull'), remote: text, mode: z.enum(['ff', 'merge', 'rebase']).optional() }),
  /** `prune` also removes remote branches deleted on the remote. */
  z.object({ op: z.literal('fetch'), remote: text, prune: z.boolean().optional() }),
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
  branches: {
    name: string
    remote: boolean
    upstream: string
    ahead: number
    behind: number
    /** ISO date of the branch tip. */
    date: string
    /** Fully merged into HEAD (local branches only). */
    merged: boolean
    /** Its upstream was deleted on the remote (seen after a pruning fetch). */
    gone?: boolean
    /** Subject and author of the tip commit. */
    subject?: string
    author?: string
  }[]
  /** A merge, rebase, cherry-pick or revert waiting for conflicts to be resolved. */
  operation: '' | 'merge' | 'rebase' | 'cherry-pick' | 'revert'
  /** What the two sides of the conflicts are; only while files are in conflict. */
  sides?: ConflictSides
  /** user.name and user.email are both set. */
  identity: boolean
  /** Commits on HEAD the upstream lacks, and upstream commits HEAD lacks (at most 500 each). */
  outgoing: string[]
  incoming: string[]
  remotes: { name: string; url: string }[]
  stashes: { index: number; hash: string; message: string; date: string }[]
  tags: {
    name: string
    /** The commit the tag points at. */
    hash: string
    /** What the tag ref names: the tag object of an annotated tag, else the commit. Compares with `RemoteTag.object`. */
    object: string
    /** First line of an annotated tag's message. */
    message?: string
  }[]
  /** Working trees of this repository: the main one first, then linked ones. */
  worktrees: Worktree[]
  /** When this repository last fetched, by this app or any other (FETCH_HEAD written), ms since epoch; absent if never. */
  fetched?: number
  /** Git's speedups for large trees set in this repository: core.untrackedCache and core.fsmonitor. */
  speedup: { untrackedCache: boolean; fsmonitor: boolean }
}
/** One working tree from `git worktree list`. */
export type Worktree = {
  path: string
  head: string
  /** Checked-out branch; empty when detached or bare. */
  branch: string
  detached: boolean
  bare: boolean
  /** Reason given when it was locked (or '已锁定'). */
  locked?: string
  /** Why Git would prune it, usually a folder that is gone. */
  prunable?: string
  /** The repository's main working tree. */
  main: boolean
  /** The working tree this status was read in. */
  current: boolean
}
/** A repository's branches, remotes and worktrees, as the branch tree of a repository that is not open shows them. */
export type Refs = {
  /** Branch checked out in the working tree the repository was read in; empty when detached or bare. */
  branch: string
  detached: boolean
  branches: Status['branches']
  remotes: Status['remotes']
  worktrees: Worktree[]
}
/** What a list of many repositories shows about each one; one `git status` call. */
export type Summary = {
  head?: string
  branch: string
  detached: boolean
  upstream: string
  ahead: number
  behind: number
  /** Changed paths; an untracked folder counts once. */
  changes: number
  /** Changed paths Git already tracks (untracked files left out); a pull needs this to be 0. */
  tracked: number
  conflicts: number
  /** Remote of the upstream branch, else "origin", else the first remote; '' when there is none. */
  remote: string
  /** When this repository last fetched (FETCH_HEAD written), ms since epoch; absent if never. */
  fetched?: number
}
export type Commit = {
  hash: string
  parents: string[]
  /** History of one path only: the nearest earlier commits that changed it, for the graph to join rows by. */
  graphParents?: string[]
  /** History of one path only: the newest such commit on the current branch, whose line takes that branch's color. */
  graphHead?: boolean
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
export type Detail = {
  message: string
  files: DetailFile[]
  /** Signature check of a signed commit (`%G?`); absent when Git could not be asked. */
  signature?: { state: 'good' | 'bad' | 'unknown' | 'none'; signer: string }
}
/** What contains a commit (`contains`). */
export type Contains = { branches: string[]; remotes: string[]; tags: string[]; more: boolean }
/** A commit in a file's history, with what it did to that file (its path then, and how it changed). */
export type FileCommit = Commit & { path: string; oldPath?: string; status: string; added: number; removed: number }
/** One step of `lineHistory`: a commit and its diff of the followed lines. */
export type LineHistoryEntry = { commit: Commit; diff: string }
/** A run of lines last changed by one commit. `start` and `origStart` are 1-based. */
export type BlameGroup = { hash: string; start: number; count: number; origStart: number; origPath: string }
export type BlameCommit = {
  hash: string
  author: string
  /** ISO date the change was authored. */
  date: string
  summary: string
  /** The commit and path before this change, for "blame before this commit"; absent for the commit that added the file. */
  previous?: { hash: string; path: string }
  /** Not committed yet (the working tree's own lines). */
  uncommitted?: boolean
}
export type Blame = { lines: string[]; groups: BlameGroup[]; commits: Record<string, BlameCommit> }
/** Two commits (or a commit and the working tree) compared. */
export type CompareRange = {
  files: DetailFile[]
  /** Commits in `from..to`, newest first (at most 300); empty when `to` is the working tree. */
  commits: Commit[]
  more: boolean
}
/** Whether an operation would conflict. `available` is false when this Git cannot tell (before 2.40). */
export type Prediction = {
  available: boolean
  clean: boolean
  /** Files that would conflict; `step` is the index in the plan or the replayed commit list where it would stop. */
  conflicts: { path: string; step?: number }[]
}
/** A commit a rewrite would make, oldest first. `from` lists the old commits folded into it (first one leading). */
export type PreviewCommit = { from: string[]; subject: string; action: RewriteAction }
export type RewritePreview = {
  commits: PreviewCommit[]
  /** The new branch tip has the same files as the old one, so the working tree is left alone. */
  sameTree: boolean
  /** `memory`: done in the object store; `rebase`: a rebase that will stop at a conflict. */
  path: 'memory' | 'rebase'
  prediction: Prediction
}
/** One operation log entry: the refs an operation moved. `before` or `after` is '' for a ref made or deleted. */
export type UndoEntry = {
  id: string
  op: string
  /** ms since epoch. */
  time: number
  refs: { name: string; before: string; after: string }[]
  /** Whether `undo` would be accepted now, and if not, why (text shown as is). */
  undoable: boolean
  reason?: string
  /** The entry that the next step back (Ctrl+Z, "撤销") or forward ("重做") takes; entries are stacks like an editor's. */
  step?: 'undo' | 'redo'
}
/**
 * What Git's "ours" and "theirs" stand for: names of branches or commits as shown to the user. `kind` marks the cases
 * where the sides are not simply the current branch and the one merged in.
 */
export type ConflictSides = { ours: string; theirs: string; kind?: 'rebase' | 'revert' | 'stash' }
/** A stretch of a conflicted file: agreed text, or a conflict with both versions and their common origin. */
export type ConflictSegment = { kind: 'same'; text: string } | { kind: 'conflict'; ours: string; base: string; theirs: string }
/** One conflicted file. `ours`, `theirs` and `work` tell which versions exist. */
export type Conflict = {
  path: string
  fingerprint: string
  ours: boolean
  theirs: boolean
  work: boolean
} & (
  | { kind: 'whole'; reason: string }
  | {
      kind: 'text'
      segments: ConflictSegment[]
      eol: '\n' | '\r\n'
      /** The file was changed since Git wrote it; `current` is its text, unless that is no longer UTF-8. */
      edited: boolean
      current?: string
    }
)
/** One discarded change that can be restored: the files as they were, and what discarded them. */
export type TrashEntry = {
  id: string
  op: string
  /** ms since epoch. */
  time: number
  branch: string
  files: string[]
}
/** The count of commits of the last RECENT_DAYS days that a branch reaches; `name` as in the branch list. */
export type Beat = { name: string; remote: boolean; recent: number }
/** What went on on the current branch: the last year, for files the last 90 days. */
export type Insights = {
  /** Days with commits (YYYY-MM-DD, local time), oldest first, each with its last commit. */
  days: { date: string; count: number; hash: string }[]
  /** Most commits first (at most 100); `last` is the ISO time of the latest one, `recent` the count of late ones. */
  authors: { name: string; count: number; recent: number; last: string }[]
  /** Files changed in the most commits, first the most (at most 30); deleted files are left out. */
  files: { path: string; count: number }[]
  total: number
  /** There were more commits than counted. */
  more: boolean
}
/** One tag on a commit. */
export type TagInfo = {
  name: string
  /** What the tag ref names: the tag object of an annotated tag, else the commit itself. */
  object: string
  annotated: boolean
  /** Message of an annotated tag; empty for a lightweight one. */
  message: string
  tagger: string
  /** ISO date an annotated tag was made; empty for a lightweight one. */
  date: string
}
/** A tag as a remote has it. `object` compares with `TagInfo.object`. */
export type RemoteTag = { name: string; object: string }
/** Two branches compared from where they split. */
export type Compare = {
  /** Commits on head that base lacks, newest first (at most 300). */
  ahead: Commit[]
  /** Commits on base that head lacks, newest first (at most 300). */
  behind: Commit[]
  /** Files changed on head since the split (git diff base...head). */
  files: DetailFile[]
  /** More commits than listed on either side. */
  more: boolean
}
/** Commits a merge of one branch would bring into HEAD, newest first (at most 300). */
/** `merged`: HEAD has it. `lost`: no branch, remote branch or tag has it (rewritten, or its branch was deleted). */
export type MarkedCommit = Commit & { state: 'waiting' | 'merged' | 'lost' }
export type MergeCandidates = {
  commits: (Commit & {
    /** Its change is already in HEAD (a commit picked before, or the same patch): picking it again adds nothing. */
    applied: boolean
  })[]
  /** More commits than listed; only the whole branch can be merged then. */
  more: boolean
}
/** Base64 file contents before and after a change; absent when that side has no file or is too big. */
export type Blob = { before?: string; after?: string }
/** Line counts of one file; -1 for binary files. */
export type LineCount = { path: string; added: number; removed: number }
export type LineStats = { work: LineCount[]; index: LineCount[] }
export type Output = {
  status: Status
  refs: Refs
  summary: Summary
  lineStats: LineStats
  history: Commit[]
  commitInfo: Commit
  detail: Detail
  tagInfo: TagInfo[]
  remoteTags: RemoteTag[]
  compare: Compare
  mergeCandidates: MergeCandidates
  /** At most 300 commits; `more` when the branches have further ones. */
  unmergedCommits: { commits: Commit[]; more: boolean }
  markedCommits: MarkedCommit[]
  branchOnlyCommits: string[]
  compareDiff: string
  diff: string
  blob: Blob
  contains: Contains
  fileHistory: FileCommit[]
  lineHistory: LineHistoryEntry[]
  blame: Blame
  compareRange: CompareRange
  rangeFileDiff: string
  rangeDiff: string
  predict: Prediction
  rewritePreview: RewritePreview
  undoLog: UndoEntry[]
  conflict: Conflict
  trashLog: TrashEntry[]
  trashDiff: string
  lostCommits: Commit[]
  insights: Insights
  beats: Beat[]
  /** Latest first; the configured user is left out. */
  authors: { name: string; email: string }[]
}
export type Result<C extends Command> = C['op'] extends keyof Output ? Output[C['op']] : string
const preferenceFields = {
  theme: z.enum(['system', 'light', 'dark']),
  font: z.int().min(12).max(18),
  left: z.int().min(0).max(500),
  middle: z.int().min(0).max(900),
  /** Where the commit detail sits in the history: under the list or to its right. */
  historyLayout: z.enum(['bottom', 'right']),
  /** Height of the history list, in percent, when the detail is under it. */
  historySplit: z.int().min(15).max(85),
  accent: z.enum(['mist', 'violet', 'blue', 'green', 'orange', 'custom']),
  /** Hex color used when accent is "custom". */
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  density: z.enum(['comfortable', 'compact']),
  wrap: z.boolean(),
  split: z.boolean(),
  /** Minutes between background fetches; 0 is off. */
  autoFetch: z.int().min(0).max(240),
  /** Which repositories the timed Fetch covers. */
  fetchScope: z.enum(['current', 'all']),
  /** How Pull brings in upstream commits: ff (fast-forward only), merge or rebase. */
  pullMode: z.enum(['ff', 'merge', 'rebase']),
  /** Fetch also removes remote branches that were deleted on the remote. */
  prune: z.boolean(),
  /** System notification when a long task ends while the window is in the background. */
  notify: z.boolean(),
  /** What lies behind the panels: the app's own ground, or a material of Windows 11 (see main/window.ts). */
  material: z.enum(['solid', 'mica', 'acrylic']),
  /** A soft light on the edges of the glass that trails the pointer. */
  edgeLight: z.boolean(),
  /** Movement that runs while nothing is being done: mist, water in the buttons, the heatmap, the history graph. */
  ambient: z.boolean(),
  /** What closing the window does; 'ask' until the user has chosen. */
  closeAction: z.enum(['ask', 'tray', 'quit']),
  /** Interface language shown as the main text. */
  primaryLang: z.enum(['zh', 'en']),
  /** Language shown muted beside the main one; off shows the main language only. */
  secondaryLang: z.enum(['zh', 'en', 'off']),
  /** Operation log entries kept per repository, and for how many days. */
  undoKeep: z.int().min(10).max(500),
  undoDays: z.int().min(1).max(365),
  /** Hints for Conventional Commits subjects in the commit form. */
  commitLint: z.boolean(),
  /** Lets external agents on this computer call the app over MCP. */
  mcp: z.boolean(),
  /** Those agents may also change repositories, not only read them. */
  mcpWrite: z.boolean(),
}
const retired = z.unknown().transform(() => undefined).optional()
/** Stored preferences. Fields added after the first release default, so older config files still load. */
export const preferences = z.strictObject({
  ...preferenceFields,
  historyLayout: preferenceFields.historyLayout.default('bottom'),
  historySplit: preferenceFields.historySplit.default(45),
  accent: preferenceFields.accent.default('mist'),
  density: preferenceFields.density.default('comfortable'),
  wrap: preferenceFields.wrap.default(true),
  split: preferenceFields.split.default(false),
  accentColor: preferenceFields.accentColor.default('#4f7a68'),
  autoFetch: preferenceFields.autoFetch.default(0),
  fetchScope: preferenceFields.fetchScope.default('current'),
  pullMode: preferenceFields.pullMode.default('ff'),
  prune: preferenceFields.prune.default(false),
  notify: preferenceFields.notify.default(true),
  // What chose the background in earlier versions: still read, or those files would not load, and dropped.
  mica: retired,
  backdrop: retired,
  transparency: retired,
  material: preferenceFields.material.default('solid'),
  edgeLight: preferenceFields.edgeLight.default(true),
  ambient: preferenceFields.ambient.default(true),
  closeAction: preferenceFields.closeAction.default('ask'),
  primaryLang: preferenceFields.primaryLang.default(defaultLangPrefs.primaryLang),
  secondaryLang: preferenceFields.secondaryLang.default(defaultLangPrefs.secondaryLang),
  undoKeep: preferenceFields.undoKeep.default(50),
  undoDays: preferenceFields.undoDays.default(30),
  commitLint: preferenceFields.commitLint.default(false),
  mcp: preferenceFields.mcp.default(false),
  mcpWrite: preferenceFields.mcpWrite.default(false),
})
/** A preference update: only the fields sent. (A partial of `preferences` would fill in its defaults.) */
export const preferenceUpdate = z.strictObject(preferenceFields).partial()
/** A repository group's name: shown in lists, so short and on one line. */
export const groupName = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((v) => ![...v].some((ch) => ch.charCodeAt(0) < 32))
export const config = z.object({
  /** Which one-time changes of the defaults this file has been through (see migrate in store.ts); absent: none. */
  revision: z.int().min(0).optional(),
  prefs: preferences,
  git: z.string(),
  /** The program files are opened with; absent until one is chosen. */
  editor: z.string().optional(),
  /** What an MCP client has to present; made when MCP is first allowed. */
  mcpToken: z.string().optional(),
  repos: z.array(
    z.object({
      id: text,
      path: text,
      name: text,
      star: z.boolean(),
      /** When the repository was last opened (ms since epoch); absent in configs written before it existed. */
      opened: z.int().min(0).optional(),
      /** Group name, for sorting lists of many repositories; absent when ungrouped. */
      group: groupName.optional(),
      /** For a linked worktree: the path of its repository's main working tree. */
      worktreeOf: text.optional(),
    }),
  ),
  /** The open repository. Older configs have none: the first repository is then the open one. */
  active: z.string().optional(),
  /** Ids of the repositories open in tabs, in tab order; absent in configs written before there were tabs (see openTabs). */
  tabs: z.array(text).optional(),
  /** Workspaces whose tab was closed, by group name ('' is the default one). Their repositories stay listed. */
  closedSpaces: z.array(z.string()).optional(),
  width: z.int(),
  height: z.int(),
  x: z.int().optional(),
  y: z.int().optional(),
  maximized: z.boolean().optional(),
})
export type Settings = z.infer<typeof config>
export type Prefs = Settings['prefs']
export type Repo = Settings['repos'][number]
export const action = z.discriminatedUnion('op', [
  z.object({ op: z.enum(['load', 'chooseGit', 'resetGit', 'chooseEditor', 'resetEditor', 'add', 'init', 'openLogs', 'resetMcpToken']) }),
  /** A folder dropped on the window; must be the root of a repository. */
  z.object({ op: z.literal('addPath'), path: text }),
  z.object({ op: z.literal('trash'), id: text, path: text }),
  z.object({ op: z.literal('clone'), url: text }),
  z.object({ op: z.enum(['visit', 'star', 'forget', 'locate', 'open', 'trust']), id: text }),
  /** Closes the tab of a repository, which stays in the list; its running tasks go on. */
  z.object({ op: z.literal('closeTab'), id: text }),
  z.object({ op: z.literal('moveTab'), id: text, to: z.int().min(0).max(10000) }),
  /** Closes the tab of a workspace ('' is the default one) until one of its repositories is opened again. */
  z.object({ op: z.literal('closeSpace'), group: z.union([groupName, z.literal('')]) }),
  z.object({ op: z.literal('prefs'), prefs: preferenceUpdate }),
  z.object({ op: z.literal('revealFile'), id: text, path: text }),
  /** Opens a file of the repository, or the repository itself, in the chosen editor; asks for one when there is none. */
  z.object({ op: z.literal('openEditor'), id: text, path: text.optional() }),
  z.object({ op: z.literal('openTerminal'), id: text }),
  /** Puts repositories in a group; an empty name takes them out of their group. */
  z.object({ op: z.literal('group'), ids: z.array(text).nonempty().max(1000), group: z.union([groupName, z.literal('')]) }),
  /** Picks a parent folder and lists the repositories inside it, for `addMany`. */
  z.object({ op: z.literal('scan') }),
  /** Adds repositories found by the last `scan`; any other path is refused. */
  z.object({
    op: z.literal('addMany'),
    paths: z.array(text).nonempty().max(500),
    group: z.union([groupName, z.literal('')]).optional(),
  }),
  /** Opens a worktree of the repository `id` as a repository entry (added to the list when new). */
  z.object({ op: z.literal('openWorktree'), id: text, path: text }),
  /** Shows the folder of a worktree that the repository `id` lists in Explorer. */
  z.object({ op: z.literal('revealWorktree'), id: text, path: text }),
])
export type Action = z.infer<typeof action>
export type State = Settings & {
  /** Version of the bundled app, shown in the settings "about" section. */
  appVersion: string
  version: string
  /** Whether this system can draw Mica and Acrylic behind the window (Windows 11 22H2 and later). */
  materials: boolean
  warning: string
  /** Id of the open repository, or '' when there is none. */
  active: string
  /** Ids of the repositories open in tabs, in tab order. */
  tabs: string[]
  /** Repositories whose folder is gone or no longer a repository root. */
  missing: string[]
  /** Where MCP clients connect, and why the server is not listening although it is allowed. */
  mcp: { url: string; error: string }
  /** Result of a `scan`, only in the answer to it. */
  scan?: ScanResult
  /** Result of an `addMany`, only in the answer to it. */
  added?: { path: string; error?: string }[]
}
/** Repositories found below a folder the user picked. */
export type ScanResult = {
  root: string
  found: { path: string; name: string; known: boolean }[]
  /** The scan stopped early (too many folders or repositories); the list is partial. */
  partial: boolean
}
/** A write or network Git task, for the list of tasks running across repositories. */
export type TaskInfo = {
  id: number
  /** Repository id; '' for clone and other tasks not tied to a registered repository. */
  repo: string
  op: string
  /** 'preparing': checking, and asking the user where it has to; the page shows no progress for it yet. */
  state: 'queued' | 'preparing' | 'running'
  /** ms since epoch when the task was created. */
  started: number
}
/** What the main process asks of the page: a reload key was pressed, or something was chosen in the tray or a notice. */
export type AppRequest = 'refresh' | 'reload' | 'show' | 'fetchAll' | 'settings' | 'log'
export interface API {
  windowControl: (op: 'minimize' | 'toggleMaximize' | 'close') => Promise<void>
  isMaximized: () => Promise<boolean>
  onMaximized: (fn: (maximized: boolean) => void) => () => void
  manage: (a: Action) => Promise<State>
  /** AI providers and the messages they write (see ai.ts). */
  ai: (request: AiRequest) => Promise<AiReply>
  /** How the `commit` jobs of `ai` are getting on; returns how to stop listening. */
  onAiProgress(fn: (progress: AiProgress) => void): () => void
  run: <C extends Command>(id: string, c: C) => Promise<Result<C>>
  cancel: (id: string) => Promise<void>
  /**
   * Asks the user once, in a system dialog, to push the current branch of several repositories.
   * Resolves to the ids approved; each approval covers one push of that branch, as it was shown.
   */
  approvePush: (pushes: { id: string; remote: string }[]) => Promise<string[]>
  /** Cancels one task from the task list. */
  cancelTask: (task: number) => Promise<void>
  /** The current write and network tasks, then every change to them. */
  onTasks: (fn: (tasks: TaskInfo[]) => void) => () => void
  progress: (fn: (id: string, line: string) => void) => () => void
  onShortcut: (fn: (name: AppRequest) => void) => () => void
  /** The working tree or the repository's refs changed on disk (debounced). */
  onChanged: (fn: (id: string) => void) => () => void
  /** Absolute path of a dropped file; empty when unavailable. */
  pathFor: (file: File) => string
  /** Number the dot on the taskbar button stands for; 0 clears it. */
  setBadge: (count: number) => Promise<void>
  /** Records a renderer error in the local log file. */
  logError: (message: string) => void
  /** The window is about to close: write pending preferences, then call `done`. */
  onBeforeClose: (fn: (done: () => void) => void) => () => void
  /** A question the main process needs answered before it goes on; shown in the app's own dialog. */
  onAsk: (fn: (ask: AskRequest) => void) => () => void
  /**
   * Answers the question `id` from `onAsk` (`ok`: true for the confirm button) or, without `ok`, confirms
   * it is still on screen. Resolves false when the question is no longer open, so the page drops it.
   */
  replyAsk: (id: number, ok?: boolean, more?: { other?: boolean; remember?: boolean }) => Promise<boolean>
}
/** A question from the main process, shown in the app's own dialog. */
export type AskRequest = {
  id: number
  message: string
  detail: string
  /** Label of the button that goes ahead, and of the one that cancels. */
  ok: string
  cancel: string
  /** Irreversible: the confirm button is drawn as a danger action. */
  danger: boolean
  /** Label of a second way to go ahead, when there is one. */
  other?: string
  /** Label of a box to tick, when the answer can be kept for the next time. */
  remember?: string
}
/** The page's reply to an `AskRequest`; without `ok` it only confirms the question is on screen. */
export const askReply = z.object({
  id: z.int().min(1),
  ok: z.boolean().optional(),
  other: z.boolean().optional(),
  remember: z.boolean().optional(),
})
declare global {
  interface Window {
    nova: API
  }
}
