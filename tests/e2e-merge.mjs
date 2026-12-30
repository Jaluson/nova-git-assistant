import { seedProfile } from './profile.mjs'
// End-to-end check of merging a branch with a choice of commits: mark one commit to be skipped, merge the rest,
// then see that the merged ones are listed as already applied and cannot be ticked again. The skipped commit stays
// in the block of unmerged commits until its mark is taken off.
import { electron } from './fixtures/electron.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { pickEntry, unfold } from './menu.mjs'
import { idle, still } from './fixtures/big-repo.mjs'

const base = mkdtempSync(join(tmpdir(), 'nova-merge-ui-')),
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
/** Ends a process and its children, for an app that would not close (Windows: taskkill /T). */
function killTree(pid) {
  if (!pid) return
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // Already gone.
  }
}
/** Polls until `check` holds, for up to 10 seconds. */
async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('等待超时：' + what)
}
// Each commit a minute after the one before, so the order of the unmerged block, and so which of its rows move up when
// one leaves, is the same in every run.
let made = Math.floor(Date.now() / 1000) - 3600
const commit = (file, text, message) => {
  writeFileSync(join(repo, file), text)
  git('add', '.')
  const date = `${(made += 60)} +0000`
  execFileSync('git', ['commit', '-qm', message], { cwd: repo, env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
}
// main has one commit; feat-x has three: "keep a", "drop b", "keep c" (oldest first).
git('init', '-q')
commit('base.txt', 'base', 'base')
git('switch', '-qc', 'feat-x')
commit('a.txt', 'a', 'keep a')
commit('b.txt', 'b', 'drop b')
commit('c.txt', 'c', 'keep c')
git('switch', '-q', 'main')
// Two more branches, one commit each, for the batch merge.
git('switch', '-qc', 'feat-y')
commit('y.txt', 'y', 'add y')
git('switch', '-q', 'main')
git('switch', '-qc', 'feat-z')
commit('z.txt', 'z', 'add z')
git('switch', '-q', 'main')

let app, page
const errors = []
const row = (name) => page.locator('.sidebar .tree > button', { hasText: name }).first()
try {
  app = await electron.launch({ args: [`--user-data-dir=${profile}`, '.'], env, timeout: 18000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, repo)
  await page.getByRole('button', { name: /打开仓库/ }).first().click()
  await row('feat-x').waitFor()

  // The history lists what main does not have, from every branch; one of them is marked there.
  await page.keyboard.press('Control+2')
  const unmerged = page.getByTestId('unmerged-row')
  await unfold(page.locator('.ws-root'), '未合并提交')
  await unmerged.nth(4).waitFor()
  assert.equal(await unmerged.count(), 5)
  const left = unmerged.filter({ hasText: 'drop b' })
  await left.click({ button: 'right' })
  await pickEntry(page, '忽略合并')
  await left.locator('.ignored-tag').waitFor()
  const listed = page.locator('[data-testid="history-row"]', { hasText: 'drop b' })
  assert.equal(await listed.getAttribute('data-ignored'), 'true')
  await left.click()
  await page.locator('.ws-facts .ignored-tag').waitFor()
  // Delete in the block must not reach the commit selected in the list.
  await left.press('d')
  assert.equal(await page.getByRole('dialog').count(), 0)
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    await still(page)
    await page.screenshot({ path: `.test-output/merge-ignored-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: null })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 640))
  await still(page)
  await page.screenshot({ path: '.test-output/merge-ignored-narrow.png' })
  // Even in a small window the history under the block keeps rows of its own.
  assert.ok((await page.locator('.hx-list-scroll').boundingBox()).height >= 60)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1240, 790))

  // Right-click the branch, then merge it into main with a choice of commits.
  await row('feat-x').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '合并到 main…', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '合并 feat-x 到 main' })
  await picker.waitFor()
  const items = picker.locator('.merge-list li')
  await items.nth(2).waitFor()
  assert.deepEqual(await items.locator('.merge-subject').allInnerTexts(), ['keep c', 'drop b', 'keep a'])
  // The marked "drop b" starts unticked and can still be ticked; the button counts what is ticked.
  const box = picker.locator('.merge-list li', { hasText: 'drop b' }).getByRole('checkbox')
  assert.equal(await box.isChecked(), false)
  await box.click()
  await picker.getByRole('button', { name: '合并 3 个提交', exact: true }).waitFor()
  await box.click()
  // A commit without a mark is left out by hand the same way.
  const byHand = picker.locator('.merge-list li', { hasText: 'keep a' }).getByRole('checkbox')
  await byHand.click()
  await picker.getByRole('button', { name: '合并 1 个提交', exact: true }).waitFor()
  await byHand.click()
  await still(page)
  await page.screenshot({ path: '.test-output/merge-ignored-picker.png' })
  const go = picker.getByRole('button', { name: '合并 2 个提交', exact: true })
  await go.click()
  await picker.waitFor({ state: 'detached' })
  // The dialog closes before Git finishes; wait for the merge to land in the repository.
  await until(() => git('log', '--format=%s', '-1') === 'keep c', 'the merge of the picked commits')
  assert.equal(git('log', '--format=%s', '-3'), 'keep c\nkeep a\nbase')
  assert.equal(existsSync(join(repo, 'b.txt')), false)
  assert.equal(existsSync(join(repo, 'a.txt')) && existsSync(join(repo, 'c.txt')), true)

  // Opened again: the two merged commits are shown as already applied and cannot be ticked; the
  // left-out one is still open.
  await row('feat-x').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '合并到 main…', exact: true }).click()
  const again = page.getByRole('dialog', { name: '合并 feat-x 到 main' })
  await again.locator('.merge-list li').nth(2).waitFor()
  const applied = again.locator('.merge-list li[data-applied]')
  assert.equal(await applied.count(), 2)
  assert.equal(await applied.first().getByRole('checkbox').isDisabled(), true)
  assert.match(await again.locator('.merge-list').innerText(), /已有此更改/)
  // The one left is still marked, so nothing is ticked and there is nothing to merge until the user ticks it.
  assert.equal(await again.getByRole('button', { name: '合并 0 个提交', exact: true }).isDisabled(), true)
  await again.getByRole('button', { name: '取消', exact: true }).click()
  await again.waitFor({ state: 'detached' })

  // Batch: select feat-y and feat-z and merge them into main one after the other. The first one is skipped,
  // so only the second one's picker is confirmed.
  await row('feat-y').click({ modifiers: ['Control'] })
  await row('feat-z').click({ modifiers: ['Control'] })
  await page.getByRole('toolbar', { name: '已选 2 个分支' }).getByRole('button', { name: '合并', exact: true }).click()
  const first = page.getByRole('dialog', { name: /^合并 feat-[yz] 到 main（1\/2）$/ })
  await first.waitFor()
  const skipped = (await first.locator('header strong').innerText()).match(/feat-[yz]/)[0]
  await first.getByRole('button', { name: '跳过', exact: true }).click()
  await first.waitFor({ state: 'detached' })
  const second = page.getByRole('dialog', { name: /^合并 feat-[yz] 到 main（2\/2）$/ })
  await second.waitFor()
  const merged = (await second.locator('header strong').innerText()).match(/feat-[yz]/)[0]
  assert.notEqual(merged, skipped)
  // The last branch of a batch cannot be skipped; there is nothing after it to move on to.
  assert.equal(await second.getByRole('button', { name: '跳过', exact: true }).count(), 0)
  await second.getByRole('button', { name: '合并 1 个提交', exact: true }).click()
  await second.waitFor({ state: 'detached' })
  const letter = merged.slice(5)
  // The file appears while git merge is still working; the merge is done once MERGE_HEAD is gone.
  await until(
    () => existsSync(join(repo, letter + '.txt')) && !existsSync(join(repo, '.git', 'MERGE_HEAD')),
    'the second branch of the batch to merge',
  )
  assert.equal(existsSync(join(repo, skipped.slice(5) + '.txt')), false)
  // The batch's summary comes only after its Git write has finished, so the app is idle before it is closed.
  await page.getByText('已合并 1 个分支到 main').waitFor()
  // What is left stays listed; the mark comes off from the same menu, and goes back on.
  const kept = page.getByTestId('unmerged-row').filter({ hasText: 'drop b' })
  await kept.click({ button: 'right' })
  await pickEntry(page, '取消忽略合并')
  await kept.locator('.ignored-tag').waitFor({ state: 'detached' })
  assert.equal(await kept.getAttribute('data-ignored'), null)
  await kept.click({ button: 'right' })
  await pickEntry(page, '忽略合并')
  await kept.locator('.ignored-tag').waitFor()

  // A pick in the block leaves an open rebase plan alone; Escape from the block still closes the panel.
  const rows = page.getByTestId('history-row')
  await page.locator(`[data-testid="history-row"][data-hash="${git('rev-parse', 'HEAD^1')}"]`).click({ button: 'right' })
  await pickEntry(page, '从此处交互式变基…')
  const plan = page.getByTestId('rebase-panel')
  await plan.waitFor()
  await kept.click()
  await still(page)
  assert.equal(await plan.isVisible(), true)
  await kept.press('Escape')
  await plan.waitFor({ state: 'detached' })

  // Picking several from the batch bar says that one is marked, and picks them all.
  const other = 'add ' + skipped.slice(5)
  await rows.filter({ hasText: 'drop b' }).click()
  await rows.filter({ hasText: other }).click({ modifiers: ['Control'] })
  await page.getByTestId('batch-bar').getByRole('button', { name: '拣选到当前分支', exact: true }).click()
  const ask = page.getByRole('dialog', { name: '拣选 2 个提交' })
  await ask.getByText('其中 1 个提交已标记为忽略合并。').waitFor()
  await ask.getByRole('button', { name: '拣选', exact: true }).click()
  await until(() => {
    const top = git('log', '--format=%s', '-2').split('\n')
    return top.includes('drop b') && top.includes(other)
  }, 'both picked commits')
  // The write ends after Git does (it also records the operation log); closing earlier would ask about a running write.
  await idle(page)
  assert.deepEqual(errors, [])
  console.log('Merge with a choice of commits UI OK')
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: '.test-output/merge-failure.png' }).catch(() => {})
    console.error((await page.locator('body').innerText()).slice(0, 1200))
  }
  console.error(e)
  process.exitCode = 1
} finally {
  // A stuck app (for example one that asks to confirm closing while Git runs) must not hang the run or outlive it:
  // past the limit its process tree is ended, and the run fails.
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
  // Electron may still hold files in the profile for a moment; a leftover temp folder is reported, and fails the run.
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 4 })
  } catch (err) {
    process.exitCode = 1
    console.error('临时目录没有删除：' + base, err.message)
  }
}
