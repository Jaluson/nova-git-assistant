import { seedProfile } from './profile.mjs'
// End-to-end check of selecting several branches in the sidebar: Ctrl/Shift selection, comparing
// two or more branches, history limited to the selection, and batch delete.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const base = mkdtempSync(join(tmpdir(), 'nova-select-ui-')),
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
const commit = (file, text) => {
  writeFileSync(join(repo, file), text)
  git('add', '.')
  git('commit', '-qm', `${file} ${text}`)
}
// main has one commit; feat-a is one commit ahead, feat-b one commit on its own, feat-c merged (no commits).
git('init', '-q')
commit('a.txt', 'one')
git('switch', '-qc', 'feat-a')
commit('a.txt', 'a1')
git('switch', '-q', 'main')
git('switch', '-qc', 'feat-b')
commit('b.txt', 'b')
git('switch', '-q', 'main')
git('branch', 'feat-c')

let app, page
const errors = []
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first()
const row = (name) => page.locator('.sidebar .tree > button', { hasText: name }).first()
/** An action on the selected branches, from the menu of their bar. */
const pick = async (name) => {
  await button('更多操作', page.locator('.sel-bar')).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
try {
  app = await electron.launch({ args: [`--user-data-dir=${profile}`, '.'], env, timeout: 18000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, repo)
  await page.getByRole('button', { name: /打开仓库/ }).first().click()
  await row('feat-a').waitFor()

  // Ctrl-click adds a branch; a plain click starts over with one.
  await row('feat-a').click()
  await row('feat-b').click({ modifiers: ['Control'] })
  const bar = page.locator('.sel-bar')
  await bar.getByText('已选 2 个', { exact: true }).waitFor()
  // Two branches compare directly: the first listed is the base, the other the head.
  await button('比较', bar).click()
  const compare = page.getByRole('region', { name: '比较分支' })
  await compare.getByText(/feat-b 领先 1 · 落后 1 · 1 个文件/).waitFor()
  await button('关闭比较', compare).click()
  await compare.waitFor({ state: 'detached' })
  // Closing the comparison keeps the selection.
  await bar.getByText('已选 2 个', { exact: true }).waitFor()

  // Three or more: each branch is compared with the current branch (main).
  await row('feat-a').click()
  await row('feat-b').click({ modifiers: ['Control'] })
  await row('feat-c').click({ modifiers: ['Control'] })
  await bar.getByText('已选 3 个', { exact: true }).waitFor()
  await button('比较', bar).click()
  await compare.getByRole('list', { name: '比较的分支' }).waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.cmp-heads > li').length === 4)
  await compare.locator('.cmp-heads').getByText('feat-a', { exact: true }).waitFor()
  await compare.getByText('↑1 ↓0 · 1 个文件').first().waitFor()
  await button('移除 feat-c', compare).click()
  await page.waitForFunction(() => document.querySelectorAll('.cmp-heads > li').length === 3)
  await button('关闭比较', compare).click()
  await compare.waitFor({ state: 'detached' })

  // Shift-click selects the rows from the anchor to the clicked one; Escape clears the selection.
  await row('feat-a').click()
  await row('feat-c').click({ modifiers: ['Shift'] })
  await bar.getByText('已选 3 个', { exact: true }).waitFor()
  assert.equal(await page.locator('.sidebar .tree > button[aria-pressed="true"]').count(), 3)
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'detached' })

  // History limited to the selection, shown as a removable filter.
  await row('feat-a').click()
  await row('feat-b').click({ modifiers: ['Control'] })
  await pick('查看所选分支的提交历史')
  const filters = page.locator('.ws-active-filters')
  await filters.getByText('所选 2 个').waitFor()
  await button('全部清除', filters).click()
  await filters.waitFor({ state: 'detached' })

  // Batch delete: feat-c is merged and goes; feat-b is not merged and stays, and the answer says why.
  await row('feat-b').click()
  await row('feat-c').click({ modifiers: ['Control'] })
  await pick('删除所选本地分支…')
  // The app's own confirm dialog: go ahead.
  const ask = page.getByRole('dialog', { name: '请确认' })
  await ask.waitFor()
  await ask.getByRole('button', { name: '确认', exact: true }).click()
  await page.getByText('已删除 1 个分支；未删除：feat-b').first().waitFor()
  assert.match(git('branch', '--format=%(refname:short)'), /feat-b/)
  assert.doesNotMatch(git('branch', '--format=%(refname:short)'), /feat-c/)
  assert.deepEqual(errors, [])
  console.log('Multi-branch selection UI OK')
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: '.test-output/select-failure.png' }).catch(() => {})
    console.error((await page.locator('body').innerText()).slice(0, 1200))
  }
  throw e
} finally {
  if (app) await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  rmSync(base, { recursive: true, force: true, maxRetries: 4 })
}
