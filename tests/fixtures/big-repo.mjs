// Owner: T1. Fixtures and small harness helpers shared by the history e2e scripts and the perf script.
//
// - createSandbox(): an isolated user directory + Git environment inside the system temp directory.
// - buildBigRepo(): a large synthetic repository (default 100 000 commits) written with `git fast-import`.
// - buildScenario(): a small repository with a bare remote, pushed and unpushed commits and a conflicting branch.
// - launchApp()/openHistory()/closeApp(): start the real Electron app against a repository and stop it again.
//
// Nothing here touches a real repository: every Git call uses GIT_CONFIG_NOSYSTEM, GIT_CONFIG_GLOBAL (a temp file)
// and GIT_CEILING_DIRECTORIES, and everything is created below os.tmpdir().
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, openSync, writeSync, closeSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { seedProfile } from '../profile.mjs'
import { pickEntry, walkMenu } from '../menu.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Ends a process and its children (Windows: taskkill /T), for an app that would not close. */
export function killTree(pid) {
  if (!pid) return
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // Already gone.
  }
}

/** Polls until `check` returns a truthy value (sync or async), for up to `ms`. */
export async function until(check, what, ms = 10000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try {
      last = await check()
      if (last) return last
    } catch (e) {
      last = e
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('等待超时：' + (typeof what === 'function' ? what() : what) + (last instanceof Error ? '（' + last.message + '）' : ''))
}

/** An isolated profile directory and Git environment. `cleanup()` removes everything, retrying while Electron lets go. */
export function createSandbox(prefix = 'nova-hist-') {
  const base = mkdtempSync(join(tmpdir(), prefix))
  const profile = join(base, 'profile')
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_|^ELECTRON_RUN_AS_NODE/i.test(key)),
  )
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(base, 'config'),
    GIT_CEILING_DIRECTORIES: base,
  })
  writeFileSync(env.GIT_CONFIG_GLOBAL, '[init]\n defaultBranch=main\n[user]\n name=Developer\n email=test@example.invalid\n')
  mkdirSync(profile)
  seedProfile(profile)
  mkdirSync(join(root, '.test-output'), { recursive: true })
  /** Runs Git in `cwd` and returns trimmed stdout; throws with stderr on failure. */
  const git = (cwd, ...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).trim()
  const gitOk = (cwd, ...args) => {
    try {
      git(cwd, ...args)
      return true
    } catch {
      return false
    }
  }
  const cleanup = () => {
    try {
      rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
      return true
    } catch (err) {
      console.error('临时目录没有删除：' + base, err.message)
      process.exitCode = 1
      return false
    }
  }
  return { base, profile, env, git, gitOk, cleanup }
}

/** A growing fast-import stream that is flushed to a file, so 100 000 commits never sit in one string. */
class Stream {
  constructor(file) {
    this.fd = openSync(file, 'w')
    this.parts = []
    this.size = 0
  }
  push(chunk) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')
    this.parts.push(buf)
    this.size += buf.length
    if (this.size > 8 << 20) this.flush()
  }
  /** A `data` command: byte length, then the payload. */
  data(payload) {
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8')
    this.push(`data ${buf.length}\n`)
    this.push(buf)
    this.push('\n')
  }
  flush() {
    if (this.parts.length) writeSync(this.fd, Buffer.concat(this.parts))
    this.parts = []
    this.size = 0
  }
  close() {
    this.flush()
    closeSync(this.fd)
  }
}

const AUTHORS = [
  ['Developer', 'test@example.invalid'],
  ['Alice Reviewer', 'alice@example.invalid'],
  ['Bob Builder', 'bob@example.invalid'],
  ['Carol Chen', 'carol@example.invalid'],
  ['Dmitri Petrov', 'dmitri@example.invalid'],
  ['Eve Martin', 'eve@example.invalid'],
]

/** Content of the long file for Blame: every version rewrites a different subset of the lines. */
function longContent(version) {
  const lines = []
  for (let j = 0; j < 1500; j++) lines.push(`line ${j}` + (version > 0 && j % 7 === version % 7 ? ` rev${version}` : ''))
  return lines.join('\n') + '\n'
}

/**
 * Builds a large repository with `git fast-import`.
 *
 * - `commits`: how many commits on main (default 100 000; set NOVA_PERF_COMMITS for the perf script).
 * - every `sideEvery` commits a three-commit side branch is merged back (a merge commit), the last `keepBranches`
 *   of those branches stay as local branches.
 * - tags: `v0.1` on the first commit, lightweight `t<N>` every `tagEvery` commits, annotated `release-<k>` three times.
 * - files: `src/mod0..mod96.txt` (changed by every commit), `src/long.txt` (1 500 lines, rewritten a few times, for
 *   Blame), `assets/logo.bin` (binary), `docs/old-name.txt` renamed to `docs/new-name.txt` half way (rename tracking).
 * - every 997th commit is a "fix: needle ..." commit (search target).
 */
export function buildBigRepo(sb, dir, options = {}) {
  const commits = options.commits ?? 100000
  const sideEvery = options.sideEvery ?? 400
  const keepBranches = options.keepBranches ?? 8
  const tagEvery = options.tagEvery ?? Math.max(10, Math.floor(commits / 10))
  mkdirSync(dir, { recursive: true })
  sb.git(dir, 'init', '-q')
  const streamFile = join(sb.base, 'big-stream.txt')
  const out = new Stream(streamFile)
  const now = Math.floor(Date.now() / 1000)
  const when = (i) => now - (commits - i) * 600
  const who = (i) => AUTHORS[i % AUTHORS.length]
  const renameAt = Math.floor(commits / 2)
  const longAt = new Set([1, Math.floor(commits / 5), Math.floor(commits / 3), Math.floor(commits / 2), Math.floor((commits * 4) / 5)])
  const binaryAt = new Set([2, Math.floor(commits / 2) + 1])
  const sideBranches = []
  let mark = 0
  let prevMain = 0
  const recentMain = []
  let longVersion = 0
  for (let i = 0; i < commits; i++) {
    const side = i > 10 && i % sideEvery === 0
    let sideTip = 0
    if (side) {
      const name = `feature/s${i / sideEvery}`
      sideBranches.push(name)
      let from = recentMain[recentMain.length - 5] ?? prevMain
      for (let k = 1; k <= 3; k++) {
        const m = ++mark
        const a = who(i + k)
        out.push(`commit refs/heads/${name}\nmark :${m}\ncommitter ${a[0]} <${a[1]}> ${when(i) - 1800 + k * 60} +0000\n`)
        out.data(`feat: side work ${k} of ${name}\n`)
        out.push(`from :${from}\nM 100644 inline side/${i}-${k}.txt\n`)
        out.data(`side ${i} ${k}\n`)
        from = m
      }
      sideTip = from
    }
    const m = ++mark
    const a = who(i)
    const author = who(i + 2)
    const subject = side
      ? `Merge branch 'feature/s${i / sideEvery}'`
      : i % 997 === 0 && i > 0
        ? `fix: needle in module ${i % 97} (#${i})`
        : `chore: update module ${i % 97} (#${i})`
    const body = i % 50 === 0 ? `\n\nBody of commit ${i}.\n` : '\n'
    out.push(`commit refs/heads/main\nmark :${m}\n`)
    out.push(`author ${author[0]} <${author[1]}> ${when(i)} +0000\ncommitter ${a[0]} <${a[1]}> ${when(i)} +0000\n`)
    out.data(subject + body)
    if (prevMain) out.push(`from :${prevMain}\n`)
    if (side) out.push(`merge :${sideTip}\n`)
    out.push(`M 100644 inline src/mod${i % 97}.txt\n`)
    out.data(`module ${i % 97} revision ${i}\n`)
    if (i === 1) {
      out.push('M 100644 inline docs/old-name.txt\n')
      out.data('Documentation that gets renamed.\nSecond line.\n')
    }
    if (i === renameAt) out.push('R docs/old-name.txt docs/new-name.txt\n')
    if (i === renameAt + 3) {
      out.push('M 100644 inline docs/new-name.txt\n')
      out.data('Documentation that gets renamed.\nSecond line, edited after the rename.\n')
    }
    if (longAt.has(i)) {
      out.push('M 100644 inline src/long.txt\n')
      out.data(longContent(longVersion++))
    }
    if (binaryAt.has(i)) {
      out.push('M 100644 inline assets/logo.bin\n')
      out.data(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, i & 0xff, 0xff, 0, 1, 2, 3, 4, 5, 0]))
    }
    prevMain = m
    recentMain.push(m)
    if (recentMain.length > 10) recentMain.shift()
  }
  out.close()
  const fd = openSync(streamFile, 'r')
  try {
    execFileSync('git', ['fast-import', '--quiet', '--force'], {
      cwd: dir,
      env: sb.env,
      stdio: [fd, 'ignore', 'pipe'],
      maxBuffer: 1 << 26,
    })
  } finally {
    closeSync(fd)
    rmSync(streamFile, { force: true })
  }
  // Only the newest side branches stay as branches (the merges keep their commits reachable).
  for (const name of sideBranches.slice(0, Math.max(0, sideBranches.length - keepBranches)))
    sb.git(dir, 'update-ref', '-d', `refs/heads/${name}`)
  sb.git(dir, 'checkout', '-q', '-f', 'main')
  const first = sb.git(dir, 'rev-list', '--max-parents=0', 'main').split('\n')[0]
  sb.git(dir, 'tag', 'v0.1', first)
  const tags = ['v0.1']
  for (let i = tagEvery; i < commits; i += tagEvery) {
    const name = `t${i}`
    sb.git(dir, 'tag', name, `main~${commits - 1 - i}`)
    tags.push(name)
  }
  for (let k = 1; k <= 3; k++) {
    const at = Math.floor((commits * k) / 4)
    sb.git(dir, 'tag', '-a', `release-${k}`, '-m', `Release ${k}\n\nNotes for release ${k}.`, `main~${commits - 1 - at}`)
    tags.push(`release-${k}`)
  }
  // The graph file makes path filters and the first page fast, as the app's "Git 加速" would.
  sb.gitOk(dir, 'commit-graph', 'write', '--reachable', '--changed-paths')
  return {
    dir,
    commits,
    head: sb.git(dir, 'rev-parse', 'HEAD'),
    first,
    tags,
    branches: ['main', ...sideBranches.slice(-keepBranches)],
    longFile: 'src/long.txt',
    binaryFile: 'assets/logo.bin',
    renamed: { from: 'docs/old-name.txt', to: 'docs/new-name.txt' },
    needle: 'needle',
    authors: AUTHORS.map((a) => a[0]),
  }
}

/**
 * A small repository for the UI scenarios, with a bare remote.
 *
 *   pushed (origin/main has them):  base, [filler 1..N], add docs, topic work 1/2 (merged --no-ff), rename docs, add logo
 *   unpushed (local only, oldest first): u1 "local a" (a.txt, a2.txt), u2 "local shared" (edits shared.txt, adds a unique
 *     token), u3 "local b" (author Alice Reviewer), u4 "local a edit" (edits a.txt and a2.txt), u5 "local c" (with a
 *     Co-authored-by trailer and a body)
 *   branch `clash` (from base) edits shared.txt line 1 the way u2 does not, so merging it conflicts.
 *   tags: v1 (annotated, on the last pushed commit), lite (lightweight, on u3).
 *
 * Dropping u1 conflicts (u4 edits files that then do not exist); moving u4 above u1 conflicts too.
 * `options.dirty` leaves an edited tracked file and an untracked file (the WIP row shows 2 changes).
 */
export function buildScenario(sb, name = 'scenario', options = {}) {
  const fillers = options.fillers ?? 0
  const repo = join(sb.base, name)
  const hub = join(sb.base, name + '-hub.git')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', '--bare', hub], { env: sb.env })
  const git = (...args) => sb.git(repo, ...args)
  const commit = (message, files, extra = []) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, file)), { recursive: true })
      if (text === null) git('rm', '-q', file)
      else writeFileSync(join(repo, file), text)
    }
    git('add', '-A')
    git('commit', '-q', ...extra, '-m', message)
    return git('rev-parse', 'HEAD')
  }
  const h = {}
  git('init', '-q')
  h.base = commit('base', { 'shared.txt': 'alpha\nbeta\ngamma\n', 'readme.md': '# readme\n' })
  git('remote', 'add', 'origin', hub)
  // The conflicting branch is cut from base before anything else happens on main.
  git('switch', '-qc', 'clash')
  h.clash = commit('clash edit', { 'shared.txt': 'clash alpha\nbeta\ngamma\n' })
  git('switch', '-q', 'main')
  h.fillers = []
  for (let i = 1; i <= fillers; i++) h.fillers.push(commit(`filler ${i}`, { 'filler.txt': `filler ${i}\n` }))
  h.docs = commit('add docs', { 'docs-old.txt': 'documentation\nline two\n' })
  git('switch', '-qc', 'topic')
  h.topic1 = commit('topic work 1', { 'topic1.txt': 'one\n' })
  h.topic2 = commit('topic work 2', { 'topic2.txt': 'two\n' })
  git('switch', '-q', 'main')
  git('merge', '-q', '--no-ff', '-m', 'Merge branch topic', 'topic')
  h.merge = git('rev-parse', 'HEAD')
  git('mv', 'docs-old.txt', 'docs-new.txt')
  h.rename = commit('rename docs', {})
  h.logo = commit('add logo', { 'logo.bin': Buffer.from([0x89, 0x50, 0, 0, 0xff, 1, 2, 0]) })
  git('tag', '-a', 'v1', '-m', 'first release', 'HEAD')
  git('push', '-q', '-u', 'origin', 'main')
  h.pushed = git('rev-parse', 'HEAD')
  h.u1 = commit('local a', { 'a.txt': 'a1\na2\na3\n', 'a2.txt': 'x1\nx2\n' })
  h.u2 = commit('local shared', { 'shared.txt': 'alpha\nmain beta\ngamma\nunique_token_xyz\n' })
  h.u3 = commit('local b', { 'b.txt': 'b\n' }, ['--author', 'Alice Reviewer <alice@example.invalid>'])
  git('tag', 'lite', h.u3)
  h.u4 = commit('local a edit', { 'a.txt': 'a1\nA2 edited\na3\n', 'a2.txt': 'x1\nX2 edited\n' })
  h.u5 = commit(
    'local c\n\nBody line explaining c.\n\nCo-authored-by: Bob Builder <bob@example.invalid>',
    { 'c.txt': 'c\n' },
  )
  h.subjects = { u1: 'local a', u2: 'local shared', u3: 'local b', u4: 'local a edit', u5: 'local c' }
  if (options.dirty) {
    writeFileSync(join(repo, 'readme.md'), '# readme\nedited\n')
    writeFileSync(join(repo, 'untracked.txt'), 'new\n')
  }
  return { repo, hub, git, h, env: sb.env }
}

/** Fresh one-commit-ahead helper: a second clone that pushes to the hub, to make the remote move on. */
export function advanceRemote(sb, hub, name = 'other') {
  const clone = join(sb.base, name)
  execFileSync('git', ['clone', '-q', hub, clone], { env: sb.env })
  writeFileSync(join(clone, 'remote-only.txt'), 'from elsewhere\n')
  sb.git(clone, 'add', '-A')
  sb.git(clone, 'commit', '-q', '-m', 'remote only')
  sb.git(clone, 'push', '-q', 'origin', 'main')
  return sb.git(clone, 'rev-parse', 'HEAD')
}

/**
 * Starts the app against `repo` and opens the history view.
 * `options.reducedMotion`: emulate prefers-reduced-motion: reduce. `options.video`: record the window into that directory.
 * `options.openHistory` (default true) presses Ctrl+2 once the repository is loaded.
 */
export async function launchApp(sb, repo, options = {}) {
  // Every launch starts from the welcome page: an earlier launch in this sandbox left its repositories in nova.json.
  seedProfile(sb.profile)
  const launch = { args: [`--user-data-dir=${sb.profile}`, '.'], env: sb.env, timeout: 30000, cwd: root }
  if (options.video) launch.recordVideo = { dir: options.video, size: { width: 1240, height: 790 } }
  const app = await electron.launch(launch)
  const page = await app.firstWindow()
  page.setDefaultTimeout(options.timeout ?? 12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  if (options.reducedMotion !== undefined)
    await page.emulateMedia({ reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference' })
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, repo)
  await page.getByRole('button', { name: /打开仓库/ }).first().click()
  if (options.openHistory !== false) await openHistory(page)
  return { app, page, errors }
}

/** Switches to the history view (Ctrl+2 needs the repository's status first, so it is pressed until rows show). */
export async function openHistory(page) {
  const rows = page.getByTestId('history-row')
  for (let i = 0; i < 40; i++) {
    if (await rows.first().isVisible().catch(() => false)) return
    await page.keyboard.press('Control+2')
    await page.waitForTimeout(400)
  }
  await rows.first().waitFor({ timeout: 15000 })
}

/**
 * Waits until no Git task is left, ones still checking or asking included. The status bar shows none of those,
 * so it cannot tell whether closing now would ask about a running write.
 */
export async function idle(page, ms = 20000) {
  let timer
  const late = new Promise((_, fail) => {
    timer = setTimeout(() => fail(Error(`Git tasks still running after ${ms} ms`)), ms)
  })
  const done = page.evaluate(
    () =>
      new Promise((resolve) => {
        const stop = window.nova.onTasks((tasks) => {
          if (tasks.length) return
          setTimeout(() => stop())
          resolve()
        })
      }),
  )
  await Promise.race([done, late]).finally(() => clearTimeout(timer))
}

/** Closes the app within a limit, ending its process tree if it hangs; the run fails in that case. */
export async function closeApp(app) {
  if (!app) return
  // A write still running (a step ends on Git's result, the app then records the operation log) makes the window ask
  // before closing: let it finish first.
  const page = app.windows()[0]
  if (page && !page.isClosed()) {
    await idle(page).catch(() => {})
    await page.locator('.statusbar .outcome.busy').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {})
  }
  let timer
  const limit = new Promise((r) => {
    timer = setTimeout(() => r(false), 15000)
  })
  const closed = await Promise.race([app.close().then(() => true, () => false), limit])
  clearTimeout(timer)
  if (!closed) {
    killTree(app.process().pid)
    process.exitCode = 1
    console.error('应用没有在限定时间内退出，已结束它的进程树')
  }
}

/** Screenshot of the page on failure, and the first part of the body text for the log. */
export async function failureShot(page, name) {
  if (!page || page.isClosed()) return
  await page.screenshot({ path: join(root, '.test-output', name + '-failure.png') }).catch(() => {})
  console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 1200))
}

export const repoRoot = root
export const exists = existsSync

// ---------------------------------------------------------------------------------------------------------------
// UI helpers shared by the history scripts. They prefer data-testid and ARIA names; where a label is an assumption
// the helper takes a regular expression and lists what it found when nothing matches.
// ---------------------------------------------------------------------------------------------------------------

/** The history row of a commit (data-hash may hold the full or a shortened hash). */
export const rowByHash = (page, hash) => page.locator(`[data-testid="history-row"][data-hash^="${hash.slice(0, 7)}"]`)

/** The hash of the selected (aria-pressed) row, or ''. */
export const selectedHash = (page) =>
  page
    .locator('[data-testid="history-row"][aria-pressed="true"]')
    .first()
    .getAttribute('data-hash', { timeout: 1500 })
    .catch(() => '')

/** Hashes of the rows drawn right now, top to bottom. */
export const visibleHashes = (page) =>
  page.getByTestId('history-row').evaluateAll((list) => list.map((el) => el.getAttribute('data-hash') ?? ''))

/** Opens the context menu of a locator and returns what it offers: text, disabled state and any reason shown. */
export async function menuInfo(page, locator) {
  await locator.click({ button: 'right' })
  const out = []
  await walkMenu(page, async (button) => {
    out.push(
      await button.evaluate((el) => ({
        text: (el.textContent ?? '').trim(),
        disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true',
        reason: [el.getAttribute('data-tip'), el.getAttribute('title'), el.getAttribute('aria-description'), el.getAttribute('data-reason')]
          .filter(Boolean)
          .join(' '),
      })),
    )
  })
  return out
}

/** Right-click on a locator, then the menu item. */
export async function contextClick(page, locator, pattern) {
  // The app closes a menu when the repository status it was opened for refreshes (its actions could be stale), which
  // happens right after a write; opening it again then is what a person would do.
  for (let attempt = 0; ; attempt++) {
    await locator.click({ button: 'right' })
    try {
      await pickEntry(page, pattern, attempt < 2 ? 3000 : undefined)
      return
    } catch (e) {
      if (attempt >= 2 || /菜单里没有匹配/.test(e.message)) throw e
    }
  }
}

/** Closes an open menu, if any. */
export async function closeMenu(page) {
  // A submenu takes a press of its own before the menu closes.
  for (let i = 0; i < 2 && (await page.getByRole('menu').count()); i++) {
    await page.keyboard.press('Escape')
    await page.getByRole('menu').last().waitFor({ state: 'detached' }).catch(() => {})
  }
}

/**
 * The renderer's own form dialog (title, optional text fields, a confirm button): fills the text fields in order, then
 * clicks `button` (default: the last button that is not a cancel button).
 */
export async function submitPrompt(page, { fill = [], button } = {}) {
  const dialog = page.getByRole('dialog').last()
  await dialog.waitFor()
  const fields = dialog.locator('input:not([type=checkbox]):not([type=radio]), textarea')
  for (const [i, value] of fill.entries()) {
    if (value === undefined) continue
    await fields.nth(i).fill(value)
  }
  const buttons = dialog.getByRole('button')
  const names = (await buttons.allInnerTexts()).map((t) => t.trim())
  let at = button ? names.findIndex((n) => button.test(n)) : -1
  if (!button) for (let i = names.length - 1; i >= 0 && at < 0; i--) if (!/^(取消|关闭|Cancel|Close)$/i.test(names[i])) at = i
  if (at < 0) throw new Error(`对话框里没有可点的按钮：${names.join(' | ')}`)
  await buttons.nth(at).click()
  return dialog
}

/**
 * The main process's confirmation ("请确认"). Returns its text. With `optional` a missing dialog (after `wait` ms)
 * returns null instead of failing. `accept: false` answers "取消".
 */
export async function confirmMain(page, { optional = false, wait = 8000, accept = true } = {}) {
  const dialog = page.getByRole('dialog', { name: '请确认' })
  try {
    await dialog.waitFor({ timeout: wait })
  } catch (e) {
    if (optional) return null
    throw e
  }
  // Its text is set once the question has arrived from the main process.
  let text = ''
  await until(async () => (text = (await dialog.innerText()).trim()).length > 0, '确认框有内容')
  await dialog.getByRole('button', { name: accept ? '确认' : '取消', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  return text
}

/** Waits for the newest dialog to have its name, then says whether it is the main process's "请确认". */
export async function isConfirm(page) {
  const last = page.getByRole('dialog').last()
  await last.waitFor({ timeout: 8000 })
  await until(
    () => last.evaluate((el) => !!(el.getAttribute('aria-label') || document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent?.trim())),
    '对话框有名称',
  )
  return (await page.getByRole('dialog', { name: '请确认' }).count()) > 0
}

/** Escapes text for use inside a RegExp. */
export const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Chooses a search mode of the history search box (`history-search-scope`). The control may be a <select>, a group of
 * buttons / radios / tabs, or a button that opens a menu; each is handled.
 */
export async function setSearchScope(page, pattern) {
  const control = page.getByTestId('history-search-scope')
  const tag = await control.evaluate((el) => el.tagName.toLowerCase())
  if (tag === 'select') {
    const labels = await control.locator('option').allInnerTexts()
    const at = labels.findIndex((l) => pattern.test(l))
    if (at < 0) throw new Error(`搜索模式里没有 ${pattern}：${labels.join(' | ')}`)
    await control.selectOption({ index: at })
    return
  }
  const inner = control.getByRole('radio').or(control.getByRole('tab')).or(control.getByRole('button')).filter({ hasText: pattern })
  if (await inner.count()) {
    await inner.first().click()
    return
  }
  await control.click()
  const choice = page.getByRole('menuitemradio').or(page.getByRole('menuitem')).or(page.getByRole('option')).filter({ hasText: pattern })
  await choice.first().click()
}

/** Waits until no animation is running, so that what is measured or pictured is at rest. */
export const still = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))

/** Waits until the rows drawn stop changing (two equal reads in a row, 100 ms apart). */
export async function settled(page) {
  let last = null
  await until(async () => {
    const now = (await visibleHashes(page)).join(',')
    const same = now === last
    last = now
    return same
  }, '列表稳定', 15000)
}

// Running this file directly checks the fixtures: a small big repo and a scenario, then cleans up.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const sb = createSandbox('nova-fixture-check-')
  try {
    const big = buildBigRepo(sb, join(sb.base, 'big'), { commits: Number(process.env.FIXTURE_COMMITS ?? 1200) })
    const count = Number(sb.git(big.dir, 'rev-list', '--count', 'HEAD'))
    const merges = Number(sb.git(big.dir, 'rev-list', '--count', '--merges', 'HEAD'))
    console.log(`big repo: ${count} commits reachable, ${merges} merges, branches ${sb.git(big.dir, 'branch', '--format=%(refname:short)').split('\n').length}, tags ${sb.git(big.dir, 'tag').split('\n').length}`)
    if (count < big.commits || merges < 1) throw new Error('big repo has too few commits or no merges')
    const renamed = sb.git(big.dir, 'log', '--follow', '--format=%h', '--', big.renamed.to).split('\n').length
    if (renamed < 2) throw new Error('rename is not followed')
    if (!sb.git(big.dir, 'log', '--format=%s', '--grep=needle', '-1')) throw new Error('no needle commit')
    const blame = sb.git(big.dir, 'blame', '--line-porcelain', big.longFile).split('\n').filter((l) => l.startsWith('author ')).length
    if (blame !== 1500) throw new Error('blame lines ' + blame)
    const s = buildScenario(sb, 'scene', { fillers: 3, dirty: true })
    console.log('scenario:\n' + s.git('log', '--graph', '--oneline', '--all'))
    const ahead = s.git('rev-list', '--count', 'origin/main..main')
    if (ahead !== '5') throw new Error('unpushed commits: ' + ahead)
    if (s.git('status', '--porcelain').split('\n').length !== 2) throw new Error('dirty state')
    console.log('fixtures OK')
  } catch (e) {
    console.error(e)
    process.exitCode = 1
  } finally {
    sb.cleanup()
  }
}
