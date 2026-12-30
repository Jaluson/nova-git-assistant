import { seedProfile } from './profile.mjs'
// Crawls the real UI against a sample repository: opens every context menu and runs every menu
// command, clicks every toolbar and panel button, and fills and submits every dialog that opens.
// Any page error, crash or blank window fails the run; Git's own refusals are listed for review.
// `node tests/e2e-crawl.mjs` walks everything in one window. With a part number (1 to 4) it walks only that part,
// so the four parts, each with its own sample repositories and profile, can run side by side.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { unfold, walkMenu } from './menu.mjs'

const PARTS = 4
const part = process.argv[2] ? Number(process.argv[2]) : 0
if (!Number.isInteger(part) || part < 0 || part > PARTS) throw new Error(`没有第 ${process.argv[2]} 部分，共 ${PARTS} 部分`)
/** The file list of the commit open in the history. */
const COMMIT_FILES = '.ws-root :has(> .ws-file[aria-pressed])'
/** The open repository's row in the sidebar; tabs name workspaces. */
const chosen = (name) => page.locator('.sidebar .tree.chosen [data-name-of]', { hasText: new RegExp(`^${name}$`) })
/** Whether this run walks part `n`. */
const on = (n) => !part || part === n
/** Output file of this run; the parts do not overwrite each other's. */
const output = (name, ext) => `.test-output/crawl-${name}${part ? '-' + part : ''}.${ext}`

const base = mkdtempSync(join(tmpdir(), 'nova-crawl-')),
  profile = join(base, 'profile'),
  hub = join(base, 'hub.git'),
  mirror = join(base, 'mirror.git'),
  repo = join(base, 'repo'),
  other = join(base, 'other')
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
mkdirSync('.test-output', { recursive: true })
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
const commit = (cwd, file, text, message = `${file} ${text}`) => {
  writeFileSync(join(cwd, file), text)
  git(cwd, 'add', '--', file)
  git(cwd, 'commit', '-qm', message)
}

// A repository with most of what a real one has: diverged, merged and conflicting branches,
// two remotes, tags, stashes, a worktree and every kind of working tree change.
git(base, 'init', '-q', '--bare', hub)
git(base, 'init', '-q', '--bare', mirror)
mkdirSync(repo)
git(repo, 'init', '-q')
git(repo, 'remote', 'add', 'origin', hub)
git(repo, 'remote', 'add', 'upstream', mirror)
commit(repo, 'readme.md', '# Demo\n\nline\n'.repeat(3), 'docs: readme')
commit(repo, 'src.ts', Array.from({ length: 60 }, (_, i) => `export const v${i} = ${i}\n`).join(''), 'feat: values')
commit(repo, 'conflict.txt', 'base\n', 'chore: conflict base')
git(repo, 'tag', '-a', 'v1.0.0', '-m', 'first release')
git(repo, 'switch', '-qc', 'feature/ui')
commit(repo, 'ui.txt', 'ui 1\n', 'feat(ui): one')
commit(repo, 'ui.txt', 'ui 2\n', 'feat(ui): two')
git(repo, 'switch', '-q', 'main')
git(repo, 'switch', '-qc', 'topic')
commit(repo, 'topic.txt', 'topic\n', 'feat: topic')
git(repo, 'switch', '-q', 'main')
git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge branch topic', 'topic')
git(repo, 'switch', '-qc', 'clash')
commit(repo, 'conflict.txt', 'theirs\n', 'fix: clash side')
git(repo, 'switch', '-q', 'main')
commit(repo, 'conflict.txt', 'ours\n', 'fix: main side')
git(repo, 'tag', 'v1.1.0')
git(repo, 'push', '-q', '-u', 'origin', 'main', 'feature/ui', 'topic', '--tags')
git(repo, 'push', '-q', 'upstream', 'main')
git(repo, 'fetch', '-q', '--all')
git(repo, 'branch', '--set-upstream-to=origin/main', 'main')
// Remote-only branch, and the hub moving on so main is behind.
const seed = join(base, 'seed')
git(base, 'clone', '-q', hub, 'seed')
git(seed, 'switch', '-qc', 'remote-only')
commit(seed, 'r.txt', 'r\n')
git(seed, 'push', '-q', 'origin', 'remote-only')
git(seed, 'switch', '-q', 'main')
commit(seed, 'hub.txt', 'hub\n')
git(seed, 'push', '-q', 'origin', 'main')
git(repo, 'fetch', '-q', 'origin')
// Stashes.
writeFileSync(join(repo, 'readme.md'), '# Demo stashed\n')
git(repo, 'stash', 'push', '-q', '-m', 'wip one')
writeFileSync(join(repo, 'stash-new.txt'), 'untracked in stash\n')
git(repo, 'stash', 'push', '-q', '-u', '-m', 'wip two')
// A worktree.
git(repo, 'worktree', 'add', '-q', join(base, 'repo-wt'), 'topic')
// Working tree: modified (several hunks), staged, untracked, deleted, renamed, binary, odd names.
const lines = Array.from({ length: 60 }, (_, i) => `export const v${i} = ${i}\n`)
lines[3] = 'export const v3 = 300\n'
lines[40] = 'export const v40 = 4000\n'
writeFileSync(join(repo, 'src.ts'), lines.join(''))
writeFileSync(join(repo, 'staged.txt'), 'staged\n')
git(repo, 'add', 'staged.txt')
writeFileSync(join(repo, 'new file 新文件.md'), '你好\n')
unlinkSync(join(repo, 'conflict.txt'))
mkdirSync(join(repo, 'notes'))
git(repo, 'mv', 'topic.txt', 'notes/topic.txt')
writeFileSync(
  join(repo, 'logo.png'),
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
)
// A second repository for the multi-repository views.
mkdirSync(other)
git(other, 'init', '-q')
commit(other, 'a.txt', 'a\n')

// A third repository stopped in the middle of a conflicting merge.
const merging = join(base, 'merging')
mkdirSync(merging)
git(merging, 'init', '-q')
commit(merging, 'c.txt', 'base\n')
commit(merging, 'keep.txt', 'keep\n')
git(merging, 'switch', '-qc', 'side')
commit(merging, 'c.txt', 'side\n')
commit(merging, 'gone.txt', 'side only\n')
git(merging, 'switch', '-q', 'main')
commit(merging, 'c.txt', 'main\n')
writeFileSync(join(merging, 'gone.txt'), 'main only\n')
git(merging, 'add', 'gone.txt')
git(merging, 'commit', '-qm', 'main gone')
try {
  git(merging, 'merge', '-q', 'side')
} catch {
  // Expected: both files conflict.
}

let app, page
const pageErrors = []
const gitErrors = []
const stuck = []
/** Steps after which something was still loading or moving when the wait ran out. */
const unsettled = []
const visited = []
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first()
/** Waits until no Git task is running and animations have settled. A finished one that keeps its last frame stays listed. */
async function idle() {
  await page.waitForTimeout(150)
  await page
    .waitForFunction(
      () =>
        !document.querySelector('.spin, [aria-busy="true"]') &&
        // Ambient decoration repeats for as long as it is switched on, which the walk through the settings does.
        document.getAnimations().every((a) => a.playState === 'finished' || a.effect?.getTiming().iterations === Infinity),
      null,
      { timeout: 15000 },
    )
    .catch(async () => {
      // Still busy after 15 seconds: say what is, since a mark or an animation that never ends slows every later step.
      const what = await page.evaluate(() => [
        ...[...document.querySelectorAll('.spin, [aria-busy="true"]')].map((e) => 'busy ' + e.outerHTML.slice(0, 120)),
        ...document.getAnimations().map((a) => `animation ${a.animationName ?? a.id} ${a.playState} on ${a.effect?.target?.outerHTML.slice(0, 120)}`),
      ]).catch(() => [])
      unsettled.push(`${visited.at(-1) ?? '启动'}: ${what.slice(0, 3).join(' | ')}`)
    })
}
async function alive(context) {
  // The title bar is on every page; the toolbar folds away on the overview.
  const ok = await page
    .locator('header.title')
    .first()
    .isVisible()
    .catch(() => false)
  const crashed = await page.locator('.crash').count()
  if (!ok || crashed) {
    await page.screenshot({ path: output('dead', 'png') }).catch(() => {})
    throw new Error(`窗口在「${context}」之后不再正常显示`)
  }
  // Nothing may lie below the end of the page: bringing something into view would then scroll the whole window.
  const extra = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight)
  if (extra > 0) throw new Error(`窗口在「${context}」之后多出 ${extra}px，可以被滚动`)
}
async function takeAlert(context) {
  // A failure is said across the top; the close button there drops it before it reaches the sidebar.
  const alert = page.locator('.toasts[data-top] .toast').first()
  // innerText() waits for the element, so with no alert showing it would burn the whole default timeout on every step.
  if (!(await alert.count())) return
  const text = ((await alert.innerText().catch(() => '')) || '').trim()
  if (text) {
    gitErrors.push(`${context}: ${text.replace(/\s+/g, ' ').slice(0, 220)}`)
    // Dismiss so the next step starts clean.
    const close = alert.getByRole('button', { name: '关闭提示' })
    if (await close.count()) await close.click().catch(() => {})
  }
}
/** Fills empty fields with a usable value and submits; anything still open is closed. */
async function handleDialog(context) {
  for (let round = 0; round < 3; round++) {
    const dialog = page.locator('dialog[open]').last()
    if (!(await dialog.count())) return
    const title = ((await dialog.locator('h2, h1, header').first().innerText().catch(() => '')) || '').trim()
    for (const input of await dialog.locator('input[type=text], input:not([type]), textarea').all()) {
      if (!(await input.isEditable().catch(() => false))) continue
      if (!(await input.inputValue().catch(() => 'x'))) await input.fill(`qa-${Date.now() % 100000}`).catch(() => {})
    }
    const primary = dialog.locator('button.primary:enabled').first()
    if (await primary.count()) {
      await primary.click().catch(() => {})
      await idle()
      if (await dialog.isVisible().catch(() => false)) {
        const errorText = ((await dialog.locator('[role=alert], .error, .field-error').allInnerTexts().catch(() => [])) || []).join(' ')
        stuck.push(`${context} → 对话框「${title}」提交后仍打开 ${errorText}`.trim())
        await page.keyboard.press('Escape')
        await idle()
      }
    } else {
      await page.keyboard.press('Escape')
      await idle()
    }
  }
}
/** Commands that leave the sample repository or the app, or start another program on the desktop. */
const leaves = /终端中打开|外部编辑器中打开|退出|关闭窗口|从列表移除|^打开工作树|^打开$|切换到此仓库|^切换仓库/
/** Normalised label: names, numbers and hashes vary between runs and repositories. */
const shape = (label) =>
  label
    .replace(/[0-9a-f]{7,40}/g, '#')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
async function step(context, run, keep = false) {
  visited.push(context)
  for (let i = 0; !keep && i < 3 && (await page.locator('dialog[open]').count()); i++) {
    await page.keyboard.press('Escape')
    await idle()
  }
  await run()
  await idle()
  if (!keep) await handleDialog(context)
  await takeAlert(context)
  await alive(context)
}
/** Every element in `scope` that React gave a context menu handler, as stable locators. */
async function contextTargets(scope) {
  const count = await page.evaluate((sel) => {
    let n = 0
    for (const el of document.querySelectorAll(`${sel} *`)) {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps'))
      if (key && el[key].onContextMenu && el.getClientRects().length) el.dataset.qaMenu = String(n++)
      else delete el.dataset.qaMenu
    }
    return n
  }, scope)
  return Array.from({ length: count }, (_, i) => `${scope} [data-qa-menu="${i}"]`)
}
/**
 * Runs every command of every context menu in `scope`: the ordinary ones, or with `danger` the red ones.
 * `back` runs after each command, to return from a panel that replaced the rows.
 */
async function crawlMenus(scope, danger = false, back) {
  const done = new Set()
  const opened = new Map()
  for (let pass = 0; pass < 3; pass++) {
    const targets = await contextTargets(scope)
    for (const target of targets) {
      const el = page.locator(target)
      if (!(await el.count())) continue
      const kind = shape(((await el.innerText().catch(() => '')) || '').split('\n')[0]) || target
      const cls = (await el.getAttribute('class').catch(() => '')) || ''
      // Rows that look alike can still offer different commands (a merge commit has no cherry-pick),
      // so open each one's menu, up to a dozen per kind of row, and run only labels not seen yet.
      const key = `${cls}|${kind}`
      const seen = (opened.get(key) ?? 0) + 1
      if (seen > 12 || done.has(target)) continue
      opened.set(key, seen)
      done.add(target)
      await el.scrollIntoViewIfNeeded().catch(() => {})
      await el.click({ button: 'right' }).catch(() => {})
      const menu = page.locator('.popup[role="menu"]')
      if (!(await menu.isVisible().catch(() => false))) continue
      // Destructive commands (red, after the divider) run last, so they don't strip the sample first.
      // Submenus are walked too. An unavailable entry stays listed (greyed, with its reason) but does nothing.
      // A refresh can close the menu while it is being walked: then it is opened and read again.
      let labels = []
      for (let attempt = 1; ; attempt++) {
        labels = []
        try {
          await walkMenu(page, async (b) => {
            const [label, red, disabled] = await b.evaluate(
              (el) => [el.textContent.trim(), el.classList.contains('danger'), el.getAttribute('aria-disabled') === 'true'],
              undefined,
              { timeout: 3000 },
            )
            if (red === danger && !disabled) labels.push(label)
          })
          break
        } catch (e) {
          if (attempt >= 3) throw e
          await page.keyboard.press('Escape')
          await idle()
          // The refresh can also have removed the row; then it has no menu to read, as before the walk.
          await page.locator(target).click({ button: 'right', timeout: 3000 }).catch(() => {})
          if (!(await menu.isVisible().catch(() => false))) break
        }
      }
      await page.keyboard.press('Escape')
      for (const label of labels) {
        const id = `${scope} ${danger ? '!' : ''}${shape(label)}`
        if (done.has(id) || leaves.test(label)) continue
        done.add(id)
        if (!(await page.locator(target).count())) break
        await step(`${scope}：${kind} → ${label}`, async () => {
          // An earlier command can move or remove this row (staging a file changes its group): then there is
          // no menu to open and the command is skipped, as when the menu was first read above.
          // A menu belongs to the status it was opened on and closes when a refresh replaces it; a refresh the previous
          // command started can land right after the menu opened, so a menu that vanished is opened again.
          for (let attempt = 1; ; attempt++) {
            await page.locator(target).click({ button: 'right', timeout: 3000 }).catch(() => {})
            if (!(await page.locator('.popup[role="menu"]').count())) return
            // Labels can change after an earlier command (another current branch); match by shape.
            try {
              const found = await walkMenu(page, async (item) => {
                if (shape((await item.innerText()).trim()) !== shape(label)) return false
                // Unavailable since an earlier command changed the repository.
                if ((await item.getAttribute('aria-disabled')) === 'true') await page.keyboard.press('Escape')
                else await item.click({ timeout: 3000 })
                return true
              })
              // Gone since an earlier command changed the repository.
              if (!found) await page.keyboard.press('Escape')
              return
            } catch (e) {
              if (attempt >= 3) throw e
              await page.keyboard.press('Escape')
              await idle()
            }
          }
        })
        await back?.()
      }
    }
  }
}
/** Clicks each visible button in `scope` once, skipping window controls and the given labels. */
async function crawlButtons(scope, skip = /^$/, keep = false) {
  const done = new Set()
  for (let pass = 0; pass < 2; pass++) {
    const names = await page
      .locator(`${scope} button:visible:enabled`)
      .evaluateAll((list) => list.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()))
    for (const name of names) {
      const id = shape(name)
      if (!name || done.has(id) || skip.test(name) || /^(最小化|最大化|还原窗口|关闭|关闭窗口)$/.test(name)) continue
      done.add(id)
      const target = page.locator(`${scope} button:visible:enabled`).filter({ hasText: name }).or(
        page.locator(`${scope} button[aria-label="${name.replace(/"/g, '\\"')}"]:visible:enabled`),
      )
      if (!(await target.count())) continue
      await step(`${scope} 按钮「${name}」`, async () => {
        await target.first().click({ timeout: 3000 }).catch(() => {})
        await idle()
        // Popovers and menus a button opens are closed again; dialogs are handled by step().
        if (await page.getByRole('menu').isVisible().catch(() => false)) await page.keyboard.press('Escape')
      }, keep)
    }
  }
}
/** Remotes, tags and worktrees start folded; their rows are walked too. */
async function unfoldSidebar() {
  for (const name of ['远程', '标签', '工作树']) await unfold(page.locator('.repo-node[data-live]'), name)
}
/** Goes back to the sample repository after a command opened another one. */
async function home() {
  for (let i = 0; i < 3 && (await page.locator('dialog[open], section.overview').count()); i++) {
    await page.keyboard.press('Escape')
    await idle()
  }
  // Panels and toggles an earlier step left behind: the comparison and a hidden sidebar.
  const compare = page.getByRole('button', { name: '关闭比较', exact: true })
  if (await compare.isVisible().catch(() => false)) await compare.click().catch(() => {})
  if (!(await page.locator('.sidebar').isVisible())) await page.keyboard.press('Control+B')
  await idle()
  if (await chosen('repo').count()) return
  await page.keyboard.press('Control+K')
  const palette = page.getByRole('dialog', { name: '命令面板' })
  // The palette lists 50 commands at most; typing keeps the repository entry among them once branches pile up.
  await palette.locator('input').fill('切换仓库 repo')
  await palette.getByRole('option', { name: /^切换仓库 repo\b/ }).filter({ hasNotText: 'repo-' }).first().click()
  await chosen('repo').waitFor()
  await idle()
}

try {
  app = await electron.launch({ args: [`--user-data-dir=${profile}`, '.'], env, timeout: 18000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => pageErrors.push(`${visited.at(-1) ?? '启动'}: ${e.message}`))
  page.on('crash', () => pageErrors.push(`${visited.at(-1)}: 界面进程崩溃`))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|favicon/.test(m.text()))
      pageErrors.push(`${visited.at(-1) ?? '启动'}: console ${m.text().slice(0, 200)}`)
  })
  // The app's own confirm dialog: confirm everything and record it, except the close-time "still
  // running" question, which waits (as the system box did). Survives reloads via addInitScript.
  const autoAnswer = () => {
    if (window.__autoAnswer) return
    window.__autoAnswer = true
    // A dialog is added first and opened by showModal() later, so the `open` attribute is watched too:
    // otherwise a question that arrives between the two is never answered and the app stays busy.
    new MutationObserver(() => {
      const d = document.querySelector('dialog[aria-label="请确认"][open]:not([data-leaving])')
      if (!d || d.dataset.answered) return
      d.dataset.answered = '1'
      const message = d.querySelector('.ask-head span')?.textContent ?? ''
      window.recordAsk?.(message)
      const buttons = d.querySelectorAll('.ask footer button')
      ;(message.startsWith('仍有 Git 操作') ? buttons[0] : buttons[1]).click()
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
  }
  globalThis.asked = []
  await page.exposeFunction('recordAsk', (message) => globalThis.asked.push(message))
  await page.addInitScript(autoAnswer)
  await page.evaluate(autoAnswer)
  // Native dialogs: pick nothing, launch nothing outside the app.
  await app.evaluate(({ dialog, shell }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    dialog.showSaveDialog = async () => ({ canceled: true })
    shell.openPath = async () => ''
    shell.openExternal = async () => {}
    shell.showItemInFolder = () => {}
    shell.trashItem = async () => {}
  })
  // Add both repositories.
  for (const path of [other, repo]) {
    await app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
    }, path)
    await page.keyboard.press('Control+O')
    await idle()
  }
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
  })
  await chosen('repo').waitFor()
  const onboarding = page.getByRole('button', { name: '关闭新手引导' })
  if (await onboarding.isVisible().catch(() => false)) await onboarding.click()
  await idle()
  await page.screenshot({ path: output('start', 'png') })

  if (on(1)) {
    // Workspace: file rows, diff and their menus and buttons.
    await crawlMenus('.ws-root')
    await crawlButtons('.ws-root', /删除|丢弃/)
    await home()
  }
  if (on(2)) {
    // Sidebar: repositories, branches, remotes, tags, stashes and worktrees.
    await unfoldSidebar()
    await crawlMenus('.sidebar')
    await home()
    // The fold toggles of the repository tree would hide the rows the other buttons are in; they have their own check in e2e.mjs.
    await crawlButtons('.sidebar', /删除|移除|^折叠 |^展开 /)
    await home()
  }
  if (on(1)) {
    // History: commit rows, the commit detail and its files.
    await button('历史').click().catch(() => {})
    await idle()
    // The open commit's files and the toolbar on their own first: later commands leave other panels in their place,
    // and the buttons of the whole view start with the tabs, which switch away from the history.
    const closePanel = async () => {
      const close = page.locator('.ws-root').getByRole('button', { name: /^关闭/ })
      if (!(await page.locator(COMMIT_FILES).count()) && (await close.count())) await close.first().click()
      await idle()
    }
    await closePanel()
    // The first part of the walk may have ended in the history with the file list folded; that is remembered.
    const folded = page.locator('.ws-root button[aria-expanded="false"]').filter({ hasText: '更改的文件' })
    if (await folded.count()) await folded.first().click()
    await page.locator(COMMIT_FILES).first().waitFor()
    await crawlMenus(COMMIT_FILES, false, closePanel)
    await crawlButtons('.hx-tb')
    await closePanel()
    await crawlMenus('.ws-root')
    await crawlButtons('.ws-root', /删除|丢弃/)
    await home()
    await button('工作区').click().catch(() => {})
    await idle()
    // Toolbar and status bar.
    await crawlButtons('.bar')
    await home()
    await crawlButtons('.statusbar')
    await home()
    // Settings: every control inside the dialog, which stays open.
    await page.keyboard.press('Control+,')
    await page.locator('dialog[open]').waitFor()
    // English stays out: switching the language has its own test (e2e-lang), and once on, the Chinese labels
    // this run looks up and skips by (the dialog's 关闭 button, say) no longer match.
    // Only the chosen section is on screen, so visit each one through the left-hand navigation.
    const sectionCount = await page.locator('dialog[open] .settings-nav button').count()
    if (sectionCount < 5) throw new Error(`设置分类只有 ${sectionCount} 项`)
    for (let i = 0; i < sectionCount; i++) {
      await page.locator('dialog[open] .settings-nav button').nth(i).click()
      await crawlButtons('dialog[open] .settings-main', /重置|清除|关闭|移除|^English$/, true)
    }
    for (const select of await page.locator('dialog[open] select').all()) {
      const values = await select.locator('option').evaluateAll((o) => o.map((x) => x.value))
      for (const v of values) await step(`设置 下拉框 ${v}`, () => select.selectOption(v), true)
    }
    for (const box of await page.locator('dialog[open] input[type=checkbox]').all()) {
      await step('设置 勾选框', () => box.click(), true)
      await step('设置 勾选框还原', () => box.click(), true)
    }
    await page.keyboard.press('Escape')
    await idle()
    await home()
  }
  if (on(3)) {
    // Overview: rows, groups and batch buttons; removing repositories is left out.
    // The shortcut toggles, so open it from the palette, which only ever opens it.
    const showOverview = async () => {
      if (!(await page.locator('section.overview').count())) {
        await page.keyboard.press('Control+K')
        await page.getByRole('dialog', { name: '命令面板' }).getByRole('option', { name: /^工作空间总览/ }).click()
      }
      await page.locator('section.overview').waitFor()
    }
    await showOverview()
    // Wait for the first read of every repository; batch buttons stay disabled until then.
    await page.locator('section.overview button[data-tip^="重新读取所有仓库的状态"]:enabled').waitFor({ timeout: 30000 })
    await crawlMenus('section.overview')
    await crawlButtons('section.overview', /移除|关闭|Push/, true)
    // Batch operations on a selection: tick every row, run each, then clear the selection.
    // A row's "open" button leaves the overview for that repository; come back before the next part.
    await showOverview()
    // The filter chips just clicked may have left an empty list; show every repository again.
    await page.locator('section.overview .ov-chip').first().click()
    await step('总览 全选', () => page.getByRole('checkbox', { name: '全选当前列表' }).check(), true)
    await crawlButtons('section.overview [aria-label="批量操作"]')
    await page.locator('section.overview button[data-tip^="重新读取所有仓库的状态"]:enabled').waitFor({ timeout: 60000 })
    await step('总览 取消全选', () => page.getByRole('checkbox', { name: '全选当前列表' }).uncheck(), true)
    await page.keyboard.press('Escape')
    await idle()
    await home()
    // Compare: pick sides, swap, commits and files.
    await page.keyboard.press('Control+K')
    await page.getByRole('dialog', { name: '命令面板' }).getByRole('option', { name: '比较分支…' }).click()
    await page.locator('section.compare').waitFor()
    // Two branches that each have commits of their own, so there are files and a diff whichever way round they are.
    for (const [side, branch] of [['基准分支', /^main/], ['比较分支', /^clash/]]) {
      await page.locator('section.compare').getByRole('button', { name: side }).click()
      await page.getByRole('option', { name: branch }).first().click()
      await idle()
    }
    await crawlMenus('section.compare')
    await crawlButtons('section.compare', /关闭比较/, true)
    await page.keyboard.press('Escape')
    await idle()
    await home()
  }
  if (on(4)) {
    // Destructive commands last: workspace, history, sidebar, overview.
    await crawlMenus('.ws-root', true)
    await home()
    await button('历史').click().catch(() => {})
    await idle()
    await crawlMenus('.ws-root', true)
    await home()
    await button('工作区').click().catch(() => {})
    await unfoldSidebar()
    await crawlMenus('.sidebar', true)
    await home()
  }
  if (on(3)) {
    // Every keyboard shortcut.
    for (const key of ['F5', 'Control+R', 'Control+1', 'Control+2', 'Control+1', 'Control+Shift+A', 'Control+Shift+S', 'Control+Shift+N', 'Control+B', 'Control+B', 'Control+,', 'Control+/', ']', '[', 'n', 'p', 'Control+K'])
      await step(`快捷键 ${key}`, () => page.keyboard.press(key))
    await home()
    await page.keyboard.press('Control+K')
    const palette = page.getByRole('dialog', { name: '命令面板' })
    await palette.waitFor()
    const commands = (await palette.getByRole('option').allInnerTexts()).map((t) => t.split('\n')[0].trim())
    await page.keyboard.press('Escape')
    for (const name of commands) {
      if (leaves.test(name)) continue
      await step(`命令面板「${name}」`, async () => {
        await page.keyboard.press('Control+K')
        await palette.waitFor()
        await palette.getByRole('option', { name }).first().click()
        await idle()
        if (await page.getByRole('menu').isVisible().catch(() => false)) await page.keyboard.press('Escape')
        // Panels opened from the palette (overview, compare, settings) close with Escape.
        for (let i = 0; i < 2 && (await page.locator('dialog[open], [role=region][aria-label]').count()); i++)
          await page.keyboard.press('Escape')
      })
      await home()
    }
  }
  if (on(4)) {
    // A merge with conflicts: each side, mark resolved, abort.
    await app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
    }, merging)
    await page.keyboard.press('Control+O')
    await chosen('merging').waitFor()
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    })
    await idle()
    // The workspace view shows the conflicts; the palette may have left the history view open.
    await page.keyboard.press('Control+1')
    await idle()
    await page.locator('[data-trouble]').first().waitFor()
    // Walking the whole crawl in one window, an earlier click may have folded the conflict group; that is remembered,
    // and the file name would then only be found in the diff's heading, whose menu is another one.
    const shut = page.locator('.ws-root button[aria-expanded="false"]').filter({ hasText: '冲突' })
    if (await shut.count()) await shut.first().click()
    // Each side on its own file first: the group menu's "mark all resolved" would clear both.
    for (const [file, side] of [['c.txt', /^整个文件使用：.*（当前）/], ['gone.txt', /^整个文件使用：.*（并入）/]])
      await step(`冲突 ${file} → ${side.source}`, async () => {
        // The previous command's refresh can land just after the menu opens and closes it (its commands come from
        // the older status): open it again.
        for (let attempt = 1; ; attempt++) {
          await page.locator('.ws-root').getByText(file, { exact: true }).first().click({ button: 'right' })
          try {
            await page.getByRole('menuitem', { name: side }).click({ timeout: 3000 })
            break
          } catch (e) {
            if (attempt === 3) throw e
            await idle()
          }
        }
      })
    await crawlMenus('.ws-root')
    await crawlButtons('.ws-root', /^$/)
    await crawlMenus('.ws-root', true)
  }
  await page.screenshot({ path: output('end', 'png') })
  writeFileSync(output('visited', 'txt'), visited.join('\n'))
  const asked = globalThis.asked
  console.log(`走过 ${visited.length} 个交互，弹出 ${asked.length} 个确认框`)
  if (gitErrors.length) console.log('Git 或应用给出的错误（需要人工判断）：\n- ' + gitErrors.join('\n- '))
  if (unsettled.length) console.log('等待 15 秒后仍未停下：\n- ' + unsettled.join('\n- '))
  if (stuck.length) console.log('提交后仍打开的对话框：\n- ' + stuck.join('\n- '))
  assert.deepEqual(pageErrors, [])
  console.log('Crawl OK')
} catch (e) {
  if (page && !page.isClosed()) await page.screenshot({ path: output('failure', 'png') }).catch(() => {})
  writeFileSync(output('visited', 'txt'), visited.join('\n'))
  console.log('visited:\n' + visited.slice(-15).join('\n'))
  if (pageErrors.length) console.log('页面错误：\n- ' + pageErrors.join('\n- '))
  if (gitErrors.length) console.log('Git 错误：\n- ' + gitErrors.join('\n- '))
  throw e
} finally {
  if (app) await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  rmSync(base, { recursive: true, force: true, maxRetries: 4 })
}
