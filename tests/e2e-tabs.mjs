// End-to-end check of the workspace tabs: an old configuration, fast switching that never mixes two repositories,
// drafts, marks of workspaces in the background, work that goes on after leaving, moving a repository and restart.
import { electron } from './fixtures/electron.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { closeApp, contextClick, createSandbox, failureShot, openHistory, until } from './fixtures/big-repo.mjs'
import { seedProfile } from './profile.mjs'

const sb = createSandbox('nova-tabs-')
const names = ['alpha', 'beta', 'gamma', 'delta']
const at = (name) => join(sb.base, name)
for (const name of names) {
  mkdirSync(at(name))
  sb.git(at(name), 'init', '-q', '-b', 'on-' + name)
  for (const n of [1, 2, 3]) {
    writeFileSync(join(at(name), 'readme.md'), `${name} ${n}\n`)
    sb.git(at(name), 'add', '.')
    sb.git(at(name), 'commit', '-qm', `${name} ${n}`)
  }
  // Every repository but gamma has one change of its own.
  if (name !== 'gamma') writeFileSync(join(at(name), `only-${name}.txt`), `text of ${name}\n`)
}
// A configuration from before there were tabs: no list, one open repository. Each repository has a workspace of its own.
const workspaces = [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'))
seedProfile(sb.profile, {
  active: 'beta',
  repos: names.map((name) => ({ id: name, name, path: at(name), star: false, group: name })),
  prefs: { theme: 'light', closeAction: 'quit' },
})

let app, page
const errors = []
const start = async () => {
  app = await electron.launch({ args: [`--user-data-dir=${sb.profile}`, '.'], env: sb.env, timeout: 30000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('.tab').first().waitFor()
}
const tabs = () => page.locator('.tab strong').allInnerTexts()
const tab = (name) => page.locator('.tab', { has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) })
/** Repositories with nothing to commit. */
const clean = new Set(['gamma'])
/** The tab in front, the branch in the toolbar and the files listed all belong to `name`. */
async function shows(name) {
  await page.locator('.tab[data-open] strong', { hasText: new RegExp(`^${name}$`) }).waitFor()
  // Wait for the requested repository to replace the one shown during loading.
  await page.waitForFunction(() => !document.querySelector('.stage-layer[data-leaving]'))
  await page.locator('.bar .branch').getByText('on-' + name, { exact: true }).waitFor()
  if (clean.has(name)) await page.locator('.ws-clean:visible').getByText('工作区干净').waitFor()
  else await page.locator('.ws-change:visible', { hasText: `only-${name}.txt` }).waitFor()
}
const open = async (name) => {
  await tab(name).locator('.tab-name').click()
  await shows(name)
}
const done = (text) => console.log('ok  ', text)
try {
  await start()
  assert.deepEqual(await tabs(), workspaces)
  await shows('beta')
  done('旧配置：每个工作空间一个标签，打开的仓库所在的那个在前')

  for (const name of ['alpha', 'gamma', 'delta']) await open(name)
  // Open since the start and never read in the background: still marked once it is left.
  await tab('beta').locator('.tab-dot').waitFor()
  await open('alpha')
  assert.deepEqual(await tabs(), workspaces)
  assert.deepEqual(await page.locator('.sidebar .repo-row [data-name-of]').allInnerTexts(), ['alpha'])
  done('点标签切换工作空间，侧栏只列它的仓库')

  // Every frame of a fast switch is looked at: nothing of another repository is ever drawn under a tab.
  await page.evaluate(() => {
    window.mixed = []
    window.frames_ = 0
    const look = () => {
      window.frames_++
      const name = document.querySelector('.tab[data-open] strong')?.textContent
      const branch = document.querySelector('.bar .branch')?.textContent
      if (branch && branch !== 'on-' + name) window.mixed.push(`${name}: ${branch}`)
      for (const row of document.querySelectorAll('.ws-change'))
        if (row.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !row.closest('[inert],[data-leaving]') && !row.textContent.includes(`only-${name}`))
          window.mixed.push(`${name}: ${row.textContent}`)
      if (!window.enough) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press(i % 7 === 6 ? 'Control+Shift+Tab' : 'Control+Tab')
    await page.waitForTimeout([0, 20, 60, 140][i % 4])
  }
  // 18 forward and 2 back of 4 tabs, from the first one.
  const order = await tabs()
  await shows(order[(18 - 2) % 4])
  await page.evaluate(() => (window.enough = true))
  const seen = await page.evaluate(() => [window.frames_, [...new Set(window.mixed)]])
  assert.ok(seen[0] > 20, 'frames were looked at')
  assert.deepEqual(seen[1], [])
  done(`连切 20 次，逐帧检查 ${seen[0]} 帧，没有串数据`)

  await open('alpha')
  const summary = page.getByLabel('提交信息', { exact: true }).filter({ visible: true })
  await summary.fill('draft of alpha')
  await open('delta')
  assert.equal(await summary.inputValue(), '')
  await open('alpha')
  assert.equal(await summary.inputValue(), 'draft of alpha')
  done('提交草稿跟着各自的仓库')

  await tab('gamma').locator('.tab-dot').waitFor({ state: 'detached' })
  writeFileSync(join(at('gamma'), 'only-gamma.txt'), 'later\n')
  clean.delete('gamma')
  await tab('gamma').locator('.tab-dot').waitFor()
  done('后台仓库有改动时，标签出现标记')

  // Leaving a workspace leaves its running commit alone.
  writeFileSync(join(at('delta'), '.git', 'hooks', 'pre-commit'), '#!/bin/sh\ntouch ../delta-started\nsleep 3\n')
  await open('delta')
  await summary.fill('slow commit')
  await page.getByRole('button', { name: '全部暂存并提交 1 个文件' }).click()
  await tab('delta').locator('.spinner').waitFor()
  await open('alpha')
  await until(() => sb.git(at('delta'), 'rev-list', '--count', 'HEAD') === '4', 'the commit of the workspace that was left')
  clean.add('delta')
  await tab('delta').locator('.spinner').waitFor({ state: 'detached' })
  done('离开工作空间后任务继续')

  // A rebase plan that has not run is only in the window: it waits while other workspaces are on screen.
  await open('delta')
  await openHistory(page)
  await contextClick(page, page.getByTestId('history-row').nth(2), /交互式变基|整理/)
  const panel = page.getByTestId('rebase-panel')
  await panel.locator('li').nth(1).waitFor()
  await panel.locator('li').nth(1).focus()
  await page.keyboard.press('d')
  await panel.locator('[data-testid="rebase-run"]:enabled').waitFor()
  for (const name of ['alpha', 'gamma', 'beta']) await tab(name).locator('.tab-name').click()
  await page.locator('.tab[data-open] strong', { hasText: 'beta' }).waitFor()
  await tab('delta').locator('.tab-name').click()
  await panel.locator('[data-testid="rebase-run"]:enabled').waitFor()
  assert.equal(sb.git(at('delta'), 'rev-list', '--count', 'HEAD'), '4')
  await page.keyboard.press('Control+1')
  done('切换工作空间后，未执行的变基计划还在')

  // An id that is not in the list, or no number to move to, changes nothing.
  const saved = () => page.evaluate(() => window.nova.manage({ op: 'load' }).then((s) => s.tabs))
  const before = await saved()
  for (const action of [{ op: 'closeTab', id: 'nobody' }, { op: 'moveTab', id: 'nobody', to: 0 }, { op: 'moveTab', id: before[0], to: -1 }])
    await page.evaluate((a) => window.nova.manage(a).catch(() => {}), action)
  assert.deepEqual(await saved(), before)
  done('无效的仓库和位置不改变已打开的记录')

  // The arrow keys move between tabs and Enter opens the one in focus.
  await open('alpha')
  await tab('alpha').locator('.tab-name').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await shows(workspaces[1])
  done('键盘可在标签间移动并打开工作空间')

  // A tab opened for the first time, whose status takes long to read, while the folded sidebar is being saved: the
  // answer to the save already names the new tab, and the first read of its status must not get lost over that.
  await closeApp(app)
  await start()
  await shows(workspaces[1])
  const shownNow = await page.locator('.tab[data-open] strong').innerText()
  const list = await tabs()
  const slow = list[(list.indexOf(shownNow) + 1) % list.length]
  const hook = join(sb.base, 'slow-status')
  writeFileSync(hook, '#!/bin/sh\nsleep 1\nexit 1\n', { mode: 0o755 })
  sb.git(at(slow), 'config', 'core.fsmonitor', hook.replaceAll('\\', '/'))
  await page.keyboard.press('Control+b')
  await page.keyboard.press('Control+Tab')
  await page.locator('.bar .branch').getByText('on-' + slow, { exact: true }).waitFor()
  sb.git(at(slow), 'config', '--unset', 'core.fsmonitor')
  await page.keyboard.press('Control+b')
  await until(() => page.evaluate(() => window.nova.manage({ op: 'load' }).then((s) => s.prefs.left > 0)), 'the sidebar to be saved as open again')
  await page.locator('.sidebar .repo-row').first().waitFor()
  done('收起侧栏的同时打开很慢的仓库，内容仍会出现')

  // The overview has a heading for each workspace, and its name opens it.
  await page.keyboard.press('Control+Shift+O')
  const overview = page.locator('section.overview')
  await overview.locator('.ov-ws').nth(3).waitFor()
  await overview.locator('.ov-ws .ov-name', { hasText: 'gamma' }).click()
  await overview.waitFor({ state: 'detached' })
  await shows('gamma')
  done('从总览的工作空间标题打开它')

  // A repository moved into another workspace joins its tab; a workspace opens at the repository open there last.
  await contextClick(page, page.locator('.sidebar .repo-row > .tree').first(), '移到工作空间…')
  await page.getByLabel('工作空间名称').fill('alpha')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await until(async () => (await tabs()).join() === 'alpha,beta,delta', 'the empty workspace to leave the strip')
  await page.locator('.tab[data-open] strong', { hasText: 'alpha' }).waitFor()
  await page.locator('.bar .branch').getByText('多个分支').waitFor()
  assert.deepEqual((await page.locator('.sidebar .repo-row [data-name-of]').allInnerTexts()).sort(), ['alpha', 'gamma'])
  await tab('beta').locator('.tab-name').click()
  await shows('beta')
  await tab('alpha').locator('.tab-name').click()
  await page.locator('.sidebar .tree.chosen [data-name-of="gamma"]').waitFor()
  await page.waitForTimeout(400)
  await closeApp(app)
  await start()
  assert.deepEqual(await tabs(), ['alpha', 'beta', 'delta'])
  await page.locator('.tab[data-open] strong', { hasText: 'alpha' }).waitFor()
  await page.locator('.sidebar .tree.chosen [data-name-of="gamma"]').waitFor()
  done('移动仓库后标签随之变化，重启后回到同一个仓库')

  assert.deepEqual(errors, [])
  console.log('标签页 e2e OK')
} catch (e) {
  console.error(e)
  process.exitCode = 1
  if (page) await failureShot(page, 'tabs').catch(() => {})
} finally {
  await closeApp(app).catch(() => {})
  sb.cleanup()
}
