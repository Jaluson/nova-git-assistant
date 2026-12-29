import { seedProfile } from './profile.mjs'
import { menuEntries, pickEntry, unfold } from './menu.mjs'
import { idle, still } from './fixtures/big-repo.mjs'
// End-to-end check of the context menus of branches, remotes, worktrees, tags and commits: each one offers the
// full set of actions, and a few of them (rebase, lock/unlock, rename remote, checkout, reset) run through the real UI.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const base = mkdtempSync(join(tmpdir(), 'nova-menus-ui-')),
  profile = join(base, 'profile'),
  repo = join(base, 'work'),
  hub = join(base, 'hub.git'),
  tree = join(base, 'work-wt')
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
const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const gitOk = (...args) => {
  try {
    git(...args)
    return true
  } catch {
    return false
  }
}
function killTree(pid) {
  if (!pid) return
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // Already gone.
  }
}
async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('等待超时：' + what)
}
const commit = (file, text, message) => {
  writeFileSync(join(repo, file), text)
  git('add', '.')
  git('commit', '-qm', message)
}
// main: base. feat: base + "feat work" (ahead of main). A bare remote, a worktree on "wt" and a tag.
execFileSync('git', ['init', '-q', '--bare', hub], { env })
git('init', '-q')
commit('base.txt', 'base', 'base')
git('remote', 'add', 'origin', hub)
git('push', '-q', '-u', 'origin', 'main')
git('switch', '-qc', 'feat')
commit('feat.txt', 'feat', 'feat work')
git('switch', '-q', 'main')
git('worktree', 'add', '-q', '-b', 'wt', tree)
git('tag', 'v1', 'main')

let app, page
const errors = []
const row = (name) => page.locator('.sidebar .tree > button', { hasText: name }).first()
const menu = () => page.getByRole('menu')
// Entries in a submenu are listed as "submenu › label".
const items = () => menuEntries(page)
/**
 * The menu of `target` once it lists `name`: Git shows a change before the app has read its status again, so the menu
 * is opened again until it reflects it.
 */
async function itemsWith(target, name) {
  let list = []
  await until(async () => {
    await target.click({ button: 'right' })
    list = await items()
    if (list.some((t) => t.split(' › ').at(-1) === name)) return true
    await page.keyboard.press('Escape')
    await menu().first().waitFor({ state: 'detached' })
  }, `the menu to list ${name}`)
  return list
}
const has = (list, ...names) => {
  for (const name of names)
    assert.ok(list.some((t) => t.split(' › ').at(-1).startsWith(name)), `菜单缺少“${name}”：${list.join(' | ')}`)
}
const lacks = (list, ...names) => {
  for (const name of names)
    assert.ok(!list.some((t) => t.split(' › ').at(-1).startsWith(name)), `菜单不应有“${name}”：${list.join(' | ')}`)
}
const pick = (name) => pickEntry(page, name)
/** How many entries the menu shows before any submenu is opened. */
const shown = () => menu().first().getByRole('menuitem').count()
const confirm = async (text) => {
  const ask = page.getByRole('dialog', { name: '请确认' })
  await ask.getByText(text).waitFor()
  await ask.getByRole('button', { name: '确认', exact: true }).click()
  await ask.waitFor({ state: 'detached' })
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
  await row('feat').waitFor()

  // A local branch that is not checked out: base actions plus the new ones.
  await row('feat').click({ button: 'right' })
  let list = await items()
  has(list, '切换到此分支', '合并到 main', '在新工作树中检出', '基于 feat 新建分支', '将 main 变基到此分支', '查看提交历史', '复制分支名', '设置上游', '重命名', '删除分支')
  await page.keyboard.press('Escape')
  // The current branch: it can pull and push its upstream, change or drop it, but not rebase onto itself.
  await row('main').click({ button: 'right' })
  list = await items()
  has(list, '基于 main 新建分支', '查看提交历史', '拉取 origin/main', '推送到 origin/main', '更改上游', '取消上游', '重命名')
  lacks(list, '将 main 变基到此分支', '删除分支')
  await page.keyboard.press('Escape')

  // Rebase main onto feat (a fast-forward here): asks first, then main carries feat's commit.
  await row('feat').click({ button: 'right' })
  await pick('将 main 变基到此分支…')
  await confirm('变基当前分支？')
  await until(() => git('log', '--format=%s', '-1') === 'feat work', 'the rebase onto feat')

  // Drop main's upstream through its menu; the menu then offers to set one.
  await row('main').click({ button: 'right' })
  await pick('取消上游')
  await until(() => !gitOk('rev-parse', '--abbrev-ref', 'main@{upstream}'), 'the upstream to be dropped')
  await page.locator('.statusbar').getByText('无上游').waitFor()
  await row('main').click({ button: 'right' })
  has(await items(), '设置上游')
  await page.keyboard.press('Escape')

  // Remote: fetch, prune, copy, edit and rename.
  for (const name of ['远程', '工作树', '标签']) await unfold(page.locator('.sidebar'), name)
  await row('origin').click({ button: 'right' })
  list = await items()
  has(list, 'Fetch', 'Fetch 并清理已删除的分支', '复制名称', '复制地址', '修改地址', '重命名', '移除远程')
  await pick('重命名…')
  await page.getByLabel('新名称').fill('hub')
  await page.getByRole('button', { name: '重命名', exact: true }).click()
  await until(() => git('remote') === 'hub', 'the remote to be renamed')

  // Worktree: lock with a reason, unlock again.
  await row('work-wt').click({ button: 'right' })
  list = await items()
  has(list, '打开', '在资源管理器中显示', '复制路径', '复制分支名', '锁定', '移动', '删除工作树')
  lacks(list, '解除锁定', '重新定位')
  await pick('锁定…')
  await page.getByLabel('原因').fill('外接硬盘')
  await page.getByRole('button', { name: '锁定', exact: true }).click()
  await until(() => /locked 外接硬盘/.test(git('worktree', 'list', '--porcelain', '-z')), 'the worktree to be locked')
  list = await itemsWith(row('work-wt'), '解除锁定')
  has(list, '解除锁定')
  lacks(list, '锁定…', '移动', '删除工作树')
  await pick('解除锁定')
  await until(() => !/locked/.test(git('worktree', 'list', '--porcelain', '-z')), 'the worktree to be unlocked')
  // The main worktree has no lock, move or delete.
  await row('work').click({ button: 'right' })
  lacks(await items(), '锁定', '移动', '删除工作树')
  await page.keyboard.press('Escape')

  // Tag: new branch and detached checkout.
  await row('v1').click({ button: 'right' })
  has(await items(), '在历史中查看', '从此标签新建分支', '检出此标签（分离 HEAD）', '推送到 hub')
  await page.keyboard.press('Escape')

  // Repository row: sync and creation entries for the open repository.
  await page.locator('.sidebar .repo-row > .tree').first().click({ button: 'right' })
  list = await items()
  has(list, 'Fetch', 'Pull', 'Push', '新建分支', '新建工作树', '添加远程', '复制路径', '移到工作空间')
  await page.keyboard.press('Escape')

  // History: commit menu. Main has no upstream now, so resetting is offered.
  await page.keyboard.press('Control+2')
  const base1 = page.locator('.ws-commit', { hasText: 'base' }).last()
  await base1.waitFor()
  await base1.click({ button: 'right' })
  list = await items()
  has(list, '复制提交哈希', '复制短哈希', '复制标题', '在此创建标签', '从此提交新建分支', '在新工作树中检出', '检出此提交', 'Cherry-pick', 'Revert', '将 main 变基到此提交', '重置到此提交，更改保留在暂存区', '重置到此提交，更改保留在工作区')
  assert.ok((await shown()) <= 12, `提交菜单第一层太长：${await shown()}`)
  for (const group of ['改写提交 › ', '复制 › ']) assert.ok(list.some((t) => t.startsWith(group)), group)
  await page.screenshot({ path: '.test-output/menu-commit.png' })
  const rewrite = menu().first().getByRole('menuitem', { name: '改写提交' })
  await rewrite.focus()
  await page.keyboard.press('ArrowRight')
  const sub = page.getByRole('menu', { name: '改写提交' })
  await sub.waitFor()
  assert.ok(await sub.getByRole('menuitem').first().evaluate((el) => el === document.activeElement))
  await page.screenshot({ path: '.test-output/menu-commit-sub.png' })
  await page.keyboard.press('ArrowLeft')
  await sub.waitFor({ state: 'detached' })
  assert.ok(await rewrite.evaluate((el) => el === document.activeElement))
  // Pointing opens it as well; Escape closes the submenu first, then the menu.
  await page.mouse.move(0, 0)
  const copyEntry = menu().first().getByRole('menuitem', { name: '复制' })
  await copyEntry.hover()
  await page.getByRole('menu', { name: '复制' }).waitFor()
  // The highlight lies under the words of the entry it marks, not over them. The submenu grows out of that entry and
  // covers it on the way, so measure once it has arrived.
  await still(page)
  const onTop = await copyEntry.evaluate((el) => {
    const ground = el.closest('.popup').querySelector('.shared-indicator')
    const box = el.querySelector('span').getBoundingClientRect()
    ground.style.pointerEvents = 'auto'
    const hit = document.elementFromPoint(box.left + 4, box.top + box.height / 2)
    ground.style.pointerEvents = ''
    return el.contains(hit)
  })
  assert.ok(onTop, '菜单高亮盖住了文字')
  // A label too long for one line grows its entry instead of spilling onto the next one. Measured on a copy, so the
  // app's own nodes stay as they are.
  const grown = await copyEntry.evaluate((el) => {
    const copy = el.cloneNode(true)
    copy.querySelector('span').innerHTML =
      '重置到此提交'.repeat(5) + '<span class="bi-sub"> ' + 'keep changes in working tree '.repeat(4) + '</span>'
    el.after(copy)
    const size = { line: el.offsetHeight, height: copy.offsetHeight, spill: copy.scrollHeight - copy.clientHeight }
    copy.remove()
    return size
  })
  assert.ok(grown.height > grown.line && grown.spill <= 0, `长标签的菜单项排版错误：${JSON.stringify(grown)}`)
  await page.keyboard.press('Escape')
  await page.getByRole('menu', { name: '复制' }).waitFor({ state: 'detached' })
  assert.equal(await menu().count(), 1)
  // Moving on with the arrows leaves a submenu opened by pointing.
  await page.mouse.move(0, 0)
  await menu().first().getByRole('menuitem', { name: '复制' }).hover()
  await page.getByRole('menu', { name: '复制' }).waitFor()
  await page.keyboard.press('ArrowUp')
  await page.getByRole('menu', { name: '复制' }).waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await menu().first().waitFor({ state: 'detached' })
  await base1.click({ button: 'right' })
  // Reset keeping the changes staged: main goes back to "base" and feat's file stays staged.
  await pick('重置到此提交，更改保留在暂存区…')
  await confirm('把当前分支重置到这个提交？')
  await until(() => git('log', '--format=%s', '-1') === 'base', 'the reset to base')
  assert.match(git('status', '--porcelain'), /A {2}feat\.txt/)
  // Detached checkout of the newest commit of feat, once the reset has shown in the app.
  await page.getByTestId('history-wip').filter({ hasText: '1' }).waitFor()
  await menu().first().waitFor({ state: 'detached' })
  await page.locator('.ws-commit', { hasText: 'feat work' }).first().click({ button: 'right' })
  await pick('检出此提交（分离 HEAD）…')
  const dialog = page.getByRole('dialog', { name: /^检出 / })
  await dialog.getByRole('button', { name: '检出', exact: true }).click()
  await until(() => git('branch', '--show-current') === '', 'the detached checkout')
  assert.equal(git('log', '--format=%s', '-1'), 'feat work')
  // The write ends after Git does (it also records the operation log); closing earlier would ask about a running write.
  await idle(page)
  assert.deepEqual(errors, [])
  console.log('Context menus UI OK')
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: '.test-output/menus-failure.png' }).catch(() => {})
    console.error((await page.locator('body').innerText()).slice(0, 1500))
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
