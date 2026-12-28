// End-to-end check of the repository tabs: an old configuration, opening, fast switching that never mixes two
// repositories, drafts, marks of tabs in the background, closing with work under way, order and restart.
import { _electron as electron } from 'playwright'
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
// A configuration from before there were tabs: no list, one open repository.
seedProfile(sb.profile, {
  active: 'beta',
  repos: names.map((name) => ({ id: name, name, path: at(name), star: false })),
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
/** The tab in front, the branch in the toolbar and the files listed all belong to `name`. */
async function shows(name) {
  await page.locator('.tab[data-open] strong', { hasText: new RegExp(`^${name}$`) }).waitFor()
  // Wait for the requested repository to replace the one shown during loading.
  await page.waitForFunction(() => !document.querySelector('.stage-layer[data-leaving]'))
  await page.locator('.bar .branch').getByText('on-' + name, { exact: true }).waitFor()
  if (name === 'gamma') await page.locator('.ws-clean:visible').getByText('工作区干净').waitFor()
  else await page.locator('.ws-change:visible', { hasText: `only-${name}.txt` }).waitFor()
}
const open = async (name) => {
  await page.locator('.sidebar .repo-row .tree > button', { hasText: name }).first().click()
  await shows(name)
}
const done = (text) => console.log('ok  ', text)
try {
  await start()
  assert.deepEqual(await tabs(), ['beta'])
  await shows('beta')
  done('旧配置：打开的仓库成为唯一的标签')

  for (const name of ['alpha', 'gamma', 'delta']) await open(name)
  assert.deepEqual(await tabs(), ['beta', 'alpha', 'gamma', 'delta'])
  // Open since the start and never read in the background: still marked once it is left.
  await tab('beta').locator('.tab-dot').waitFor()
  await open('alpha')
  assert.equal((await tabs()).length, 4)
  done('一个仓库只有一个标签')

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
  // 18 forward and 2 back of 4 tabs, from the second one.
  const order = await tabs()
  await shows(order[(1 + 18 - 2) % 4])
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
  await tab('gamma').locator('.tab-dot').waitFor()
  done('后台仓库有改动时，标签出现标记')

  // Closing a tab leaves its running commit alone.
  writeFileSync(join(at('delta'), '.git', 'hooks', 'pre-commit'), '#!/bin/sh\ntouch ../delta-started\nsleep 3\n')
  await open('delta')
  await summary.fill('slow commit')
  await page.getByRole('button', { name: '全部暂存并提交 1 个文件' }).click()
  await tab('delta').locator('.spinner').waitFor()
  await page.keyboard.press('Control+W')
  await tab('delta').waitFor({ state: 'detached' })
  await until(() => sb.git(at('delta'), 'rev-list', '--count', 'HEAD') === '4', 'the commit of the closed tab')
  assert.ok(await page.locator('.sidebar .repo-row', { hasText: 'delta' }).count(), 'the repository stays in the list')
  await page.keyboard.press('Control+Shift+T')
  await tab('delta').waitFor()
  assert.deepEqual(await tabs(), order)
  done('关闭标签后任务继续，重新打开回到原来的位置')

  // A rebase plan that has not run is only in the window: closing its tab asks.
  await page.locator('.bar .branch').getByText('on-delta', { exact: true }).waitFor()
  await openHistory(page)
  await contextClick(page, page.getByTestId('history-row').nth(2), /交互式变基|整理/)
  const panel = page.getByTestId('rebase-panel')
  await panel.locator('li').nth(1).waitFor()
  await panel.locator('li').nth(1).focus()
  await page.keyboard.press('d')
  await panel.locator('[data-testid="rebase-run"]:enabled').waitFor()
  // Also when the plan is out of sight, in a tab in the background.
  await tab('beta').click()
  await shows('beta')
  await tab('delta').click({ button: 'middle' })
  const ask = page.getByRole('dialog', { name: '关闭标签 delta？' })
  await ask.getByRole('button', { name: '取消', exact: true }).click()
  await ask.waitFor({ state: 'detached' })
  assert.ok(await tab('delta').count())
  await tab('delta').locator('.tab-close').click()
  await ask.getByRole('button', { name: '关闭标签', exact: true }).click()
  await tab('delta').waitFor({ state: 'detached' })
  assert.equal(sb.git(at('delta'), 'rev-list', '--count', 'HEAD'), '4')
  done('有未执行的变基计划时，关闭标签先询问')

  // An id that is not in the list, or no number to move to, changes nothing.
  const before = await tabs()
  for (const action of [{ op: 'closeTab', id: 'nobody' }, { op: 'moveTab', id: 'nobody', to: 0 }, { op: 'moveTab', id: before[0], to: -1 }])
    await page.evaluate((a) => window.nova.manage(a).catch(() => {}), action)
  assert.deepEqual(await page.evaluate(() => window.nova.manage({ op: 'load' }).then((s) => s.tabs)), before)
  done('无效的仓库和位置不改变标签')

  // Dragged past its neighbour and back; the keyboard opens tabs right after that.
  const middle = async (name) => {
    const box = await tab(name).boundingBox()
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  for (const wanted of [[before[1], before[0], ...before.slice(2)], before]) {
    const [x, y] = await middle(before[0])
    const [to] = await middle(before[1])
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(to + (to > x ? 12 : -12), y, { steps: 8 })
    await page.mouse.up()
    assert.deepEqual(await tabs(), wanted)
    await until(async () => (await page.evaluate(() => window.nova.manage({ op: 'load' }).then((s) => s.tabs))).join() === wanted.join(), 'the order to be saved')
  }
  const other = before.find((name) => name !== before[0])
  await tab(other).locator('.tab-name').focus()
  await page.keyboard.press('Enter')
  await page.locator('.tab[data-open] strong', { hasText: other }).waitFor()
  // Pressed and let go below the strip: the pointer coming back carries nothing along.
  const [x, y] = await middle(before[0])
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 200)
  await page.mouse.up()
  await page.mouse.move(x, y)
  await page.mouse.move(x + 40, y, { steps: 4 })
  assert.equal(await page.locator('.tab[data-held]').count(), 0)
  done('拖动标签后顺序已保存，键盘仍可打开标签')

  // Moved with the keyboard, and the same after a restart.
  await tab(before[0]).locator('.tab-name').focus()
  await page.keyboard.press('Control+Shift+ArrowRight')
  const moved = [before[1], before[0], ...before.slice(2)]
  await until(async () => (await tabs()).join() === moved.join(), 'the tab to move')
  await page.waitForTimeout(400)
  const front = await page.locator('.tab[data-open] strong').innerText()
  await closeApp(app)
  await start()
  assert.deepEqual(await tabs(), moved)
  await page.locator('.tab[data-open] strong', { hasText: front }).waitFor()
  done('排序和当前标签在重启后恢复')

  // A tab opened for the first time, whose status takes long to read, while the folded sidebar is being saved: the
  // answer to the save already names the new tab, and the first read of its status must not get lost over that.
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
  done('收起侧栏的同时打开很慢的仓库，内容仍会出现')

  for (let left = moved.length; left; left--) {
    await page.keyboard.press('Control+W')
    await until(async () => (await tabs()).length === left - 1, 'a tab to close')
  }
  await page.locator('.overview').waitFor()
  await page.keyboard.press('Control+Shift+T')
  await page.locator('.tab[data-open]').waitFor()
  done('关闭最后一个标签回到仓库总览，可以重新打开')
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
