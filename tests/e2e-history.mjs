import { seedProfile } from './profile.mjs'
// End-to-end check of a long history: past 300 loaded commits only the rows near the screen exist, scrolling and
// arrow keys still reach every commit, and a tag in the sidebar scrolls the list to its commit.
import { electron } from './fixtures/electron.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { placeDetails, unfold } from './menu.mjs'

const COMMITS = 420
const base = mkdtempSync(join(tmpdir(), 'nova-history-ui-')),
  profile = join(base, 'profile'),
  repo = join(base, 'work')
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
mkdirSync(repo)
mkdirSync('.test-output', { recursive: true })
const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim()
function killTree(pid) {
  if (!pid) return
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // Already gone.
  }
}

// COMMITS commits "c0" (oldest) … "c419", three hours apart so the list has several day headings.
git('init', '-q')
const now = Math.floor(Date.now() / 1000)
let stream = ''
for (let i = 0; i < COMMITS; i++) {
  const message = `c${i}\n`
  const when = now - (COMMITS - i) * 3 * 3600
  stream += `commit refs/heads/main\nmark :${i + 1}\ncommitter Developer <test@example.invalid> ${when} +0000\n`
  stream += `data ${message.length}\n${message}${i ? `from :${i}\n` : ''}M 100644 inline f.txt\ndata ${String(i).length}\n${i}\n`
}
execFileSync('git', ['fast-import', '--quiet'], { cwd: repo, env, input: stream })
git('reset', '-q', '--hard')
// A tag a good way down the list (commit c150 is the 270th from the top), another on the newest commit.
git('tag', '-a', 'mid', '-m', 'half way\n\nsecond line', git('rev-parse', 'main~269'))
git('tag', 'top', 'main')
// A remote that has "mid" but not "top".
const hub = join(base, 'hub.git')
execFileSync('git', ['init', '-q', '--bare', hub], { env })
git('remote', 'add', 'origin', hub)
git('push', '-q', 'origin', 'mid')

let app, page
const errors = []
/** Subject of the commit shown in a row. */
/** textContent: a row that has just come into view has no innerText until it is painted (content-visibility). */
const subject = (row) => row.locator('.ws-commit-title .ws-clip').first().textContent()
/** The row of the commit with exactly this subject. */
const rowOf = (name) => page.locator('.ws-commit').filter({ has: page.locator('.ws-clip', { hasText: new RegExp(`^${name}$`) }) })
try {
  app = await electron.launch({ args: [`--user-data-dir=${profile}`, '.'], env, timeout: 18000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, repo)
  await page.getByRole('button', { name: /打开仓库/ }).first().click()
  // The shortcut only works once the repository's status is in.
  await page.getByText('工作区干净').first().waitFor()
  await page.keyboard.press('Control+2')
  await page.locator('.ws-commit').first().waitFor()

  // Short lists are drawn whole: 50 commits, 50 rows.
  assert.equal(await page.locator('.ws-commit').count(), 50)
  assert.equal(await page.locator('.ws-history[data-windowed]').count(), 0)

  // Load every page. Past 300 the list is windowed: far fewer rows than commits exist.
  for (let i = 0; i < 20 && !(await page.getByText(`已显示全部 ${COMMITS} 个提交`).count()); i++) {
    await page.getByRole('button', { name: '加载更多提交', exact: true }).click()
    await page.locator('.ws-more, .ws-end').first().waitFor()
  }
  await page.getByText(`已显示全部 ${COMMITS} 个提交`).waitFor()
  await page.locator('.ws-history[data-windowed]').waitFor()
  const scroller = page.locator('.ws-scroll:has(.ws-history)')
  const rows = page.locator('.ws-commit')
  const bounded = async () => {
    const n = await rows.count()
    assert.ok(n > 0 && n < 120, `rows in the window: ${n}`)
  }
  await bounded()
  // The list keeps its full height, so the scrollbar is the size of a list of 420 commits (standard rows are 24px).
  const height = await scroller.evaluate((el) => el.scrollHeight)
  assert.ok(height >= COMMITS * 24, `scroll height ${height}`)

  // Scrolled to the very bottom, the oldest commit is there; at the top, the newest.
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await rowOf("c0").waitFor()
  await bounded()
  await scroller.evaluate((el) => (el.scrollTop = 0))
  await rowOf(`c${COMMITS - 1}`).waitFor()
  await bounded()
  // Beside the details the list is grouped by day; the table below the tabs has a date column instead.
  assert.equal(await page.locator('.ws-day').count(), 0)
  await placeDetails(page, 'right')
  // Every heading that is drawn has its commit (no heading left alone), and one is always on top while scrolling.
  await scroller.evaluate((el) => (el.scrollTop = 6000))
  await page.locator('.ws-day').first().waitFor()
  await bounded()
  await placeDetails(page, 'bottom')
  await page.locator('.ws-day').first().waitFor({ state: 'detached' })
  await bounded()

  // The sidebar's tag scrolls the list to its commit and selects it, though its row did not exist before.
  await scroller.evaluate((el) => (el.scrollTop = 0))
  await unfold(page.locator('.sidebar'), '标签')
  await page.locator('.sidebar [data-tip^="mid →"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在历史中查看' }).click()
  const picked = page.locator('.ws-commit[aria-pressed="true"]')
  await picked.waitFor()
  assert.equal(await subject(picked), 'c150')
  const inView = await picked.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const s = el.closest('.ws-scroll').getBoundingClientRect()
    return r.top >= s.top - 1 && r.bottom <= s.bottom + 1
  })
  assert.ok(inView, 'the revealed row is on screen')
  await bounded()

  // The tag's own section: its message, and on request what the remote has. A remote delete asks first.
  const tags = page.locator('.ws-tags')
  await tags.getByText('half way').waitFor()
  await tags.getByText('附注', { exact: true }).waitFor()
  assert.equal(await tags.locator('.ws-tag-remote').count(), 0)
  await tags.getByRole('button', { name: '检查远程', exact: true }).click()
  await tags.locator('.ws-tag-remote[data-state="ok"]').waitFor()
  await tags.getByRole('button', { name: '重新检查远程', exact: true }).waitFor()
  await tags.getByRole('button', { name: 'mid', exact: true }).click()
  await page.getByRole('menuitem', { name: '从 origin 删除远程标签…' }).click()
  const ask = page.getByRole('dialog', { name: '请确认' })
  await ask.getByText('删除远程标签？').waitFor()
  await ask.getByRole('button', { name: '确认', exact: true }).click()
  // The answer is read again after the delete: the remote no longer has it, the local tag stays.
  await tags.locator('.ws-tag-remote[data-state="none"]').waitFor()
  assert.equal(execFileSync('git', ['--git-dir', hub, 'tag', '-l'], { env, encoding: 'utf8' }).trim(), '')
  assert.equal(git('tag', '-l', 'mid'), 'mid')

  // The sidebar shares that answer: both tags now show as missing on the remote, with no check made there.
  const mid = page.locator('.sidebar [data-tip^="mid →"]')
  const top = page.locator('.sidebar [data-tip^="top →"]')
  assert.match(await mid.getAttribute('data-tip'), /half way/, "an annotated tag's message is in its tooltip")
  assert.doesNotMatch(await top.getAttribute('data-tip'), /half way/)
  await page.locator('.sidebar .tag-sync[data-state="none"]').nth(1).waitFor()
  // Pushing from its menu asks again: "mid" is there, "top" still is not.
  await mid.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '推送到 origin' }).click()
  await ask.getByText('推送标签到远程？').waitFor()
  await ask.getByRole('button', { name: '确认', exact: true }).click()
  await mid.locator('.tag-sync[data-state="ok"]').waitFor()
  assert.equal(await top.locator('.tag-sync[data-state="none"]').count(), 1)
  assert.equal(execFileSync('git', ['--git-dir', hub, 'tag', '-l'], { env, encoding: 'utf8' }).trim(), 'mid')
  // The filter keeps what a remote lacks; the palette's hint says it too, so typing it finds those tags.
  await page.getByRole('button', { name: '标签操作', exact: true }).click()
  await page.getByRole('menuitem', { name: '只看远程没有的标签' }).click()
  await top.waitFor()
  assert.equal(await mid.count(), 0)
  await page.getByRole('button', { name: '只看远程没有的标签', exact: true }).click()
  await mid.waitFor()
  await page.keyboard.press('Control+K')
  const palette = page.getByRole('dialog', { name: '命令面板' })
  await palette.getByRole('combobox').fill('未推送的标签')
  await palette.getByText('查看标签 top').waitFor()
  assert.equal(await palette.getByText('查看标签 mid').count(), 0)
  await page.keyboard.press('Escape')
  await palette.waitFor({ state: 'hidden' })
  // Arrow keys walk through the window and keep going as it moves. Stopping at the ends, not wrapping.
  await picked.focus()
  // One key at a time, as typing is: each press waits for the focus to move, so the window can follow it.
  const walk = async (key, times) => {
    for (let i = 0; i < times; i++) {
      const before = await page.evaluate(() => document.activeElement?.textContent)
      await page.keyboard.press(key)
      await page.waitForFunction((was) => document.activeElement?.textContent !== was, before)
    }
  }
  await walk('ArrowDown', 40)
  const focused = page.locator('.ws-commit:focus')
  await focused.waitFor()
  assert.equal(await subject(focused), 'c110')
  await walk('ArrowUp', 40)
  assert.equal(await subject(page.locator('.ws-commit:focus')), 'c150')
  await bounded()

  // The newest commit's tag works from the top of the list too.
  await page.locator('.sidebar [data-tip^="top →"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在历史中查看' }).click()
  await rowOf(`c${COMMITS - 1}`).and(page.locator('[aria-pressed="true"]')).waitFor()
  // At the top of the list the up key stays on the first commit: a windowed list does not wrap to a row far away.
  await page.locator('.ws-commit[aria-pressed="true"]').focus()
  await page.keyboard.press('ArrowUp')
  assert.equal(await subject(page.locator('.ws-commit:focus')), `c${COMMITS - 1}`)
  // A tag made after the check was never asked about: the answers lapse rather than call it unpushed.
  git('tag', 'late', 'main~3')
  await page.keyboard.press('F5')
  await page.locator('.sidebar [data-tip^="late →"]').waitFor()
  assert.equal(await page.locator('.sidebar .tag-sync').count(), 0)
  await page.getByRole('button', { name: '检查标签是否已推送', exact: true }).click()
  await page.locator('.sidebar [data-tip^="late →"] .tag-sync[data-state="none"]').waitFor()
  // The palette runs the same check and, with no list of its own, reports what it found.
  await page.keyboard.press('Control+K')
  await palette.getByRole('combobox').fill('检查标签是否已推送')
  await page.keyboard.press('Enter')
  await page.getByText('2 个标签有的远程还没有：', { exact: false }).waitFor()
  await palette.waitFor({ state: 'hidden' })
  await page.screenshot({ path: '.test-output/history-long.png' })
  assert.deepEqual(errors, [])
  console.log('Long history UI OK')
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: '.test-output/history-failure.png' }).catch(() => {})
    console.error((await page.locator('body').innerText()).slice(0, 1200))
  }
  console.error(e)
  process.exitCode = 1
} finally {
  if (app) {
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
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 4 })
  } catch (err) {
    process.exitCode = 1
    console.error('临时目录没有删除：' + base, err.message)
  }
}
