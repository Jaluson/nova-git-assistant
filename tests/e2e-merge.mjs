import { seedProfile } from './profile.mjs'
// End-to-end check of merging a branch with a choice of commits: untick one commit, merge the rest,
// then see that the merged ones are listed as already applied and cannot be ticked again.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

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
const commit = (file, text, message) => {
  writeFileSync(join(repo, file), text)
  git('add', '.')
  git('commit', '-qm', message)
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

  // Right-click the branch, then merge it into main with a choice of commits.
  await row('feat-x').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '合并到 main…', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '合并 feat-x 到 main' })
  await picker.waitFor()
  const items = picker.locator('.merge-list li')
  await items.nth(2).waitFor()
  assert.deepEqual(await items.locator('.merge-subject').allInnerTexts(), ['keep c', 'drop b', 'keep a'])
  // Leave "drop b" out: unticked, the button counts the rest.
  await picker.locator('.merge-list li', { hasText: 'drop b' }).getByRole('checkbox').click()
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
  await again.getByRole('button', { name: '合并 1 个提交', exact: true }).waitFor()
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
