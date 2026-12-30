import { seedProfile } from './profile.mjs'
import { electron } from './fixtures/electron.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { partsOf } from './part.mjs'
import { unfold } from './menu.mjs'
const base = mkdtempSync(join(tmpdir(), 'nova-ui-')),
  profile = join(base, 'profile'),
  repo = join(base, 'demo 工作台'),
  second = join(base, 'tools')
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^GIT_|^ELECTRON_RUN_AS_NODE/i.test(key)),
)
Object.assign(env, {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(base, 'config'),
  GIT_CEILING_DIRECTORIES: base,
})
writeFileSync(
  env.GIT_CONFIG_GLOBAL,
  '[init]\n defaultBranch=main\n[user]\n name=Developer\n email=test@example.invalid\n',
)
mkdirSync(profile)
seedProfile(profile)
mkdirSync('.test-output', { recursive: true })
const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim()
for (const dir of [repo, second]) {
  mkdirSync(dir)
  execFileSync('git', ['init', '-q'], { cwd: dir, env })
}
writeFileSync(join(repo, 'index.ts'), 'export const ready = false\n')
git('add', '.')
git('commit', '-qm', '初始化工作区')
writeFileSync(join(repo, 'index.ts'), 'export const ready = true\n')
const longPath = '工作区使用说明与常见问题排查指南.md'
writeFileSync(join(repo, longPath), '# 示例\n')
const exe = process.argv[2]
let app, page, progressTimer
let passed = false
let cleanupFailed = false
const errors = []
/** Ends a process and its children, for an app that would not close (Windows: taskkill /T). */
function killTree(pid) {
  if (!pid) return
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // Already gone.
  }
}
async function launch() {
  app = await electron.launch({
    executablePath: exe ? resolve(exe) : undefined,
    args: [`--user-data-dir=${profile}`, ...(exe ? [] : ['.'])],
    env,
    timeout: 18000,
  })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  page = await app.firstWindow()
  // E2E_PROGRESS=1 saves a screenshot every minute, so a stuck run can be seen while it runs.
  if (process.env.E2E_PROGRESS) {
    mkdirSync('.test-output/progress', { recursive: true })
    progressTimer = setInterval(() => {
      const stamp = new Date().toTimeString().slice(0, 8).replaceAll(':', '')
      console.log('progress screenshot', stamp)
      page.screenshot({ path: `.test-output/progress/${stamp}.png`, timeout: 15000 }).then(
        () => {},
        (e) => console.warn('progress screenshot failed:', stamp, String(e.message).split('\n')[0]),
      )
    }, 60000)
  }
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
}
// Theme switches play a view transition that takes pointer input for a moment; wait it out.
const settle = () =>
  page.waitForFunction(() => !document.activeViewTransition && !document.getAnimations().length)
// Dialogs play a short exit animation before they leave the page; wait for it, or clicks hit the backdrop.
const escape = async () => {
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
}
/** Waits until the requested view replaces the previous one. */
const arrived = () => page.waitForFunction(() => !document.querySelector('.stage-layer[data-leaving]'))
const button = (name) => page.getByRole('button', { name, exact: true }).first()
/** Waits until `name` is the open repository. The tabs above name workspaces; the sidebar marks the repository. */
const current = (name) => page.locator('.repo-node[data-live] [data-name-of]').getByText(name).waitFor()
async function choose(dir) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, dir)
}
const part = partsOf('shell', 'commit', 'repos')
try {
  await launch()
  const guide = page.getByRole('region', { name: '新手引导' })
  const selected = () => page.evaluate(() => String(window.getSelection()))
  const originalSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  const resize = (size) =>
    app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size)
  const win = await app.browserWindow(page)
  if (part('shell')) {
    assert.equal(await page.locator('.title').evaluate((el) => getComputedStyle(el).webkitAppRegion), 'drag')
    assert.equal(await button('最小化').evaluate((el) => getComputedStyle(el).webkitAppRegion), 'no-drag')
    await button('最大化').press('Enter')
    await button('还原窗口').waitFor()
    assert.ok(await win.evaluate((w) => w.isMaximized()))
    await button('还原窗口').click()
    await button('最大化').waitFor()
    assert.equal(await win.evaluate((w) => w.isMaximized()), false)
    await win.evaluate((w) => w.maximize())
    await button('还原窗口').waitFor()
    await win.evaluate((w) => w.unmaximize())
    await button('最大化').waitFor()
    await button('最小化').click()
    assert.ok(await win.evaluate((w) => w.isMinimized()))
    await win.evaluate((w) => w.restore())
    await page.locator('.welcome-cards button').first().waitFor()
    await page.screenshot({ path: '.test-output/welcome.png' })
    // Ctrl+/ opens the shortcut list; dialogs swallow other shortcuts.
    await page.keyboard.press('Control+/')
    await page.getByRole('dialog', { name: '快捷键' }).getByText('暂存全部未暂存文件').waitFor()
    await escape()
  }
  // The welcome page shows that the app is ready to open a repository.
  await page.locator('.welcome-cards button').first().waitFor()
  await choose(repo)
  await page.keyboard.press('Control+O')
  const guideToggle = guide.getByRole('button', { name: /三步开始/ })
  const repoSearch = page.getByRole('searchbox', { name: '搜索仓库' })
  await page.locator('.ws-groupbar').first().waitFor()
  if (part('shell')) {
    // A repository with commits is past the first steps: the guide shows only when asked for.
    assert.equal(await guide.count(), 0)
    const showGuide = async () => {
      await page.keyboard.press('Control+/')
      await button('重新显示新手引导').click()
      await guide.getByRole('list').waitFor()
    }
    await showGuide()
    await guideToggle.press('Enter')
    assert.equal(await guideToggle.getAttribute('aria-expanded'), 'false')
    await guideToggle.press('Enter')
    assert.equal(await guideToggle.getAttribute('aria-expanded'), 'true')
    await button('关闭新手引导').click()
    await guide.waitFor({ state: 'hidden' })
    await showGuide()
    await guideToggle.press('Space')
    // The steps fold closed by animating their clip box to zero height; they stay in the DOM and inert.
    await guide.locator('.onboard-fold:not([data-open])').waitFor({ state: 'attached' })
    await page.waitForFunction(() => document.querySelector('.onboard-clip').getBoundingClientRect().height === 0)
    await repoSearch.fill('not-a-workspace')
    await page.locator('.sidebar').getByText('未匹配到仓库').waitFor()
    await repoSearch.fill('demo')
    await page.locator('.tree').getByText('demo 工作台').waitFor()
    await repoSearch.fill('')
  }
  if (part('shell')) {
    // The first file shows its difference by itself, without taking the focus from the search box.
    await page.locator('.ws-code').first().waitFor()
    assert.ok(await repoSearch.evaluate((el) => el === document.activeElement))
    await page.getByText('index.ts', { exact: true }).first().click()
    await page
      .getByText(/ready = true/)
      .first()
      .waitFor()
    assert.equal(await page.locator('.ws-code').innerText().then((t) => t.includes('diff --git')), false)
    await page.locator('.ws-hunk-head').first().waitFor()
    assert.equal(await page.locator('.ws-diff .stat').innerText(), '+1−1')
    // Expanded context and ignored whitespace change the line map. Each view has a one-click way back.
    const diffLine = page.locator('.ws-add .ln').last()
    for (const [option, back] of [['显示完整文件', '恢复默认上下文'], ['忽略空白变化', '显示空白变化']]) {
      await diffLine.click()
      await button('暂存选中行').waitFor()
      await button('差异更多操作').click()
      await page.getByRole('menuitem', { name: option, exact: true }).click()
      await button(back).waitFor()
      await button('暂存此块').waitFor({ state: 'detached' })
      await diffLine.click()
      await page.locator('.ws-picked').waitFor()
      await button(back).click()
      await button('暂存此块').waitFor()
      assert.equal(await page.locator('.ws-picked, .ws-copy-lines').count(), 0)
    }
    // The change list shows the same counts on the row, once the line counts have loaded.
    const row = page.locator('.ws-change', { hasText: 'index.ts' }).first()
    await row.locator('.stat').waitFor()
    assert.equal(await row.locator('.stat').innerText(), '+1−1')
    // Reload keys are forwarded as refresh and must not reload the page.
    await page.evaluate(() => (window.__alive = true))
    await page.keyboard.press('Control+R')
    await page.keyboard.press('F5')
    assert.equal(await page.evaluate(() => window.__alive), true)
    assert.equal(await page.locator('.bar').evaluate((el) => getComputedStyle(el).userSelect), 'none')
    assert.equal(
      await page.getByLabel('提交信息', { exact: true }).filter({ visible: true }).evaluate((el) => getComputedStyle(el).userSelect),
      'text',
    )
    // Ctrl+A never highlights the whole window: outside fields it selects nothing,
    // in the focused diff it selects only the diff, in a field it stays native.
    await page.locator('.statusbar').click({ position: { x: 300, y: 2 } })
    await page.keyboard.press('Control+A')
    assert.equal(await selected(), '')
    await page.locator('.ws-code').focus()
    await page.keyboard.press('Control+A')
    const diffText = await selected()
    assert.ok(diffText.includes('ready = true') && !diffText.includes('@@'), diffText)
    await page.getByLabel('提交信息', { exact: true }).filter({ visible: true }).fill('abc')
    await page.keyboard.press('Control+A')
    assert.deepEqual(
      await page.getByLabel('提交信息', { exact: true }).filter({ visible: true }).evaluate((el) => [el.selectionStart, el.selectionEnd]),
      [0, 3],
    )
    await page.getByLabel('提交信息', { exact: true }).filter({ visible: true }).fill('')
    // Enter starts a new line, for the body; it does not commit.
    const field = page.getByLabel('提交信息', { exact: true }).filter({ visible: true })
    await field.fill('abc')
    await field.press('Enter')
    assert.equal(await field.inputValue(), 'abc\n')
    await field.fill('')
    await page.keyboard.press('Control+,')
    await button('跟随系统').click()
    // The board is --desk: cool grey in the light theme, graphite in the dark.
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme })
      const bg = await page.locator('.scene').evaluate((el) => getComputedStyle(el).backgroundColor)
      assert.equal(bg, colorScheme === 'dark' ? 'rgb(20, 21, 24)' : 'rgb(236, 238, 242)')
    }
    await button('浅色').click()
    await page.locator('html[data-theme=light]').waitFor()
    await settle()
    await escape()
    await page.screenshot({ path: '.test-output/light.png' })
    // Grabbing a divider off-center must not add the surrounding gutters to the drag distance.
    for (const name of ['调整侧栏', '列表宽度']) {
      const handle = page.getByRole('separator', { name })
      const start = await handle.boundingBox()
      for (const delta of [24, 0]) {
        const box = await handle.boundingBox()
        const y = box.y + box.height / 2
        await page.mouse.move(box.x + 2, y)
        await page.mouse.down()
        await page.mouse.move(start.x + 2 + delta, y)
        await page.mouse.up()
        await page.waitForFunction(
          ({ element, x }) => element.getBoundingClientRect().x === x,
          { element: await handle.elementHandle(), x: start.x + delta },
        )
      }
    }
    await page.keyboard.press('Control+,')
    // The font stepper applies each step at once and keeps focus on the button that was pressed.
    const size = page.locator('[data-font-size]')
    const bigger = page.getByRole('button', { name: '增大字号' })
    const smaller = page.getByRole('button', { name: '减小字号' })
    const originalFont = Number(await size.getAttribute('data-font-size'))
    await bigger.click()
    await page.waitForFunction((px) => document.documentElement.style.fontSize === px + 'px', originalFont + 1)
    assert.ok(await bigger.evaluate((el) => el === document.activeElement))
    await smaller.click()
    await page.waitForFunction((px) => document.documentElement.style.fontSize === px + 'px', originalFont)
    // The largest size disables the increase button. The large size stays on for the narrow-layout
    // checks below, where it is what makes the code overflow; it is restored at the end.
    while (!(await bigger.isDisabled())) await bigger.click()
    await page.locator('html[style*="18px"]').waitFor()
    assert.ok(await page.getByRole('dialog', { name: '设置' }).isVisible())
    // Settings is a navigation on the left beside one section at a time on the right.
    const settingsNav = page.locator('.settings-nav')
    const sectionNames = await settingsNav.getByRole('button').evaluateAll((list) => list.map((b) => b.textContent.trim()))
    assert.equal(sectionNames.length, 6)
    const navBox = await settingsNav.boundingBox()
    const mainBox = await page.locator('.settings-main').boundingBox()
    assert.ok(navBox.x + navBox.width <= mainBox.x, 'navigation is left of the section')
    for (const [i, name] of sectionNames.entries()) {
      const entry = settingsNav.getByRole('button').nth(i)
      await entry.click()
      assert.equal(await entry.getAttribute('aria-current'), 'true', name)
      // The section before stays until it has faded out.
      await page.locator(`#settings-${['appearance', 'language', 'sync', 'git', 'ai', 'about'][i]}`).waitFor()
      assert.equal(await page.locator('.settings section:visible').count(), 1, name)
      assert.equal(await page.locator('.settings section:visible').getAttribute('id'), `settings-${['appearance', 'language', 'sync', 'git', 'ai', 'about'][i]}`)
    }
    await settingsNav.getByRole('button').first().click()
    await escape()
    await resize([760, 510])
    await page.waitForFunction(() => innerWidth <= 760)
    const separator = page.getByRole('separator', { name: '列表宽度' })
    await separator.press('Enter')
    await button('展开列表').waitFor()
    await separator.press('Enter')
    await button('展开列表').waitFor({ state: 'detached' })
    // Tab does not walk the window: the focus stays where it is.
    const held = await page.evaluateHandle(() => document.activeElement)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    assert.ok(await held.evaluate((el) => el === document.activeElement))
    for (const selector of ['.bar', '.sidebar', '.ws-diff > .ws-bar', '.ws-form', '.statusbar']) {
      assert.ok(await page.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth), selector)
    }
    await page.screenshot({ path: '.test-output/compact.png' })
    const code = page.locator('.ws-code:visible')
    // Long lines wrap unless turned off; only then is there anything to scroll sideways.
    assert.ok(await code.evaluate((el) => el.hasAttribute('data-wrap') &&
      [...el.querySelectorAll('.ws-line')].every((line) => line.scrollWidth <= line.clientWidth)))
    await button('差异更多操作').click()
    await page.getByRole('menuitem', { name: '关闭自动换行', exact: true }).click()
    await page.locator('.ws-code:visible:not([data-wrap])').waitFor()
    await code.evaluate((el) => el.scrollBy(60, 0))
    assert.ok(await code.evaluate((el) => el.scrollLeft > 0))
    await page.getByText(longPath, { exact: true }).click()
    await page.locator('.ws-diff').getByText(longPath, { exact: true }).waitFor()
    assert.ok(await page.locator('.ws-diff .ws-bar').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await resize(originalSize)
    await page.getByRole('button', { name: '切换侧栏' }).click()
    await page.locator('.nav').waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '切换侧栏' }).click()
    await page.locator('.nav').waitFor()
    // Exercise the stacked container breakpoint below the desktop window minimum.
    const minimum = await win.evaluate((w) => w.getMinimumSize())
    await win.evaluate((w) => w.setMinimumSize(500, 500))
    await resize([590, 720])
    await page.waitForFunction(() => innerWidth <= 590)
    // The sidebar that just came back is still growing to its width, so the breakpoint may be a few frames away.
    await separator.waitFor({ state: 'hidden' })
    const pane = await page.locator('.ws-pane:visible').boundingBox()
    const detail = await page.locator('.ws-detail:visible').boundingBox()
    assert.ok(detail.y > pane.y + pane.height)
    // Settings in a narrow window: the navigation moves above the section and nothing overflows sideways.
    await page.keyboard.press('Control+,')
    const narrowNav = await page.locator('.settings-nav').boundingBox()
    const narrowMain = await page.locator('.settings-main').boundingBox()
    assert.ok(narrowNav.y + narrowNav.height <= narrowMain.y, 'navigation is above the section')
    for (const selector of ['.settings', '.settings-main']) {
      assert.ok(await page.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth), selector)
    }
    await page.screenshot({ path: '.test-output/settings-narrow.png' })
    await escape()
    await resize(originalSize)
    await win.evaluate((w, [width, height]) => w.setMinimumSize(width, height), minimum)
    await page.keyboard.press('Control+,')
    while (Number(await size.getAttribute('data-font-size')) > originalFont) await smaller.click()
    await page.waitForFunction((px) => document.documentElement.style.fontSize === px + 'px', originalFont)
    await escape()
  }
  if (part('commit')) {
    // Confirmations are the app's own dialog (not the system one): cancel it the way a user would.
    const ask = page.getByRole('dialog', { name: '请确认' })
    // The buttons of a row are there once it is pointed at.
    await page.locator('.ws-change').first().hover()
    await button('丢弃更改').click()
    await ask.getByText('丢弃以下文件的未暂存修改？').waitFor()
    await ask.getByRole('button', { name: '取消' }).click()
    await ask.waitFor({ state: 'detached' })
    // Cancelling ends quietly: once the command has let go of the repository, there is no error to close.
    await page.locator('.statusbar .outcome.busy').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.toasts[data-top] .toast, .inc-error').count(), 0)
    assert.equal(await page.locator('.statusbar .outcome.failed').count(), 0)
    assert.match(git('diff'), /ready = true/)
    await button('全部暂存').first().click()
    await button('全部取消暂存').waitFor()
    await button('全部取消暂存').click()
    await button('全部暂存').click()
    await button('全部取消暂存').waitFor()
    const summary = page.getByLabel('提交信息', { exact: true }).filter({ visible: true })
    await summary.fill('启用工作区')
    await page.keyboard.press('Control+Enter')
    await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
    assert.equal(git('log', '-1', '--format=%s'), '启用工作区')
    // Undo from the toast keeps the changes staged.
    await page.locator('.toast').getByRole('button', { name: '撤销' }).click()
    const undo = page.getByRole('dialog', { name: '请确认' })
    await undo.waitFor()
    await undo.getByRole('button', { name: '确认', exact: true }).click()
    await undo.waitFor({ state: 'detached' })
    await button('全部取消暂存').waitFor()
    assert.equal(git('log', '-1', '--format=%s'), '初始化工作区')
    await summary.fill('启用工作区')
    await page.getByRole('button', { name: /^提交 \d+ 个文件$/ }).click()
    await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
    // The commit toast pauses while the pointer rests on it and would cover the amend button; close it.
    await page.locator('.toast').getByRole('button', { name: '关闭提示' }).click()
    await page.locator('.toast').waitFor({ state: 'detached' })
    // A clean tree needs neither a file list nor a disabled form. A draft can still be started.
    assert.equal(await page.getByRole('separator', { name: '列表宽度' }).count(), 0)
    assert.equal(await summary.count(), 0)
    await button('写提交草稿').click()
    assert.ok(await summary.evaluate((el) => el === document.activeElement))
    await summary.fill('下一步\n\n补充说明')
    await page.locator('.ws-form').getByRole('button', { name: '收起' }).click()
    await button('继续写草稿').click()
    assert.equal(await summary.inputValue(), '下一步\n\n补充说明')
    await summary.fill('')
    await page.locator('.ws-form').getByRole('button', { name: '收起' }).click()
    // Amend prefills the last message and replaces the commit.
    await button('修改上次提交').click()
    assert.ok(await page.getByLabel('修改上次提交').isChecked())
    await page.waitForFunction(() => document.querySelector('[aria-label="提交信息"]').value === '启用工作区')
    await summary.fill('启用工作区并补充说明')
    await page.getByRole('button', { name: '修改提交', exact: true }).click()
    await page.locator('.toast').getByText(/已修改提交/).waitFor()
    assert.equal(git('log', '-1', '--format=%s'), '启用工作区并补充说明')
    assert.equal(git('rev-list', '--count', 'HEAD'), '2')
    // Stash with the shortcut, then pop it from the sidebar.
    writeFileSync(join(repo, 'index.ts'), 'export const ready = "stashed"\n')
    await page.getByText('index.ts', { exact: true }).first().waitFor()
    await page.keyboard.press('Control+Shift+S')
    await page.getByRole('textbox', { name: /^说明/ }).fill('半成品')
    await button('储藏').click()
    await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
    // Clicking a stash shows what it holds before anything is restored.
    await page.locator('.tree').getByText('半成品').click()
    const stash = page.getByRole('dialog', { name: /储藏/ })
    await stash.getByText('index.ts').first().waitFor()
    await stash.getByText(/stashed/).first().waitFor()
    // The open file lies on a ground that can be seen.
    await page.waitForFunction(() => {
      const ground = document.querySelector('dialog .ws-files > .shared-indicator[data-visible]')
      const file = document.querySelector('dialog .ws-file[aria-pressed="true"]')
      if (!ground || !file) return false
      const [a, b] = [ground.getBoundingClientRect(), file.getBoundingClientRect()]
      return Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && getComputedStyle(ground).backgroundColor !== 'rgba(0, 0, 0, 0)'
    })
    await stash.getByRole('button', { name: '弹出（恢复并删除）' }).click()
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
    await page.getByText('index.ts', { exact: true }).first().waitFor()
    assert.equal(git('stash', 'list'), '')
    assert.match(git('diff'), /stashed/)
    await button('未暂存：更多操作').click()
    await page.getByRole('menuitem', { name: '丢弃全部已跟踪更改（1）' }).click()
    const discardAll = page.getByRole('dialog', { name: '请确认' })
    await discardAll.waitFor()
    await discardAll.getByRole('button', { name: '确认', exact: true }).click()
    await discardAll.waitFor({ state: 'detached' })
    await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
    await page.keyboard.press('Control+2')
    await page.locator('.ws-commit').first().click()
    // A menu opened while the previous one is still fading out is not dismissed by that exit, and stays usable.
    await page.locator('.ws-commit').first().click({ button: 'right' })
    await page.keyboard.press('Escape')
    await page.locator('.ws-commit').first().click({ button: 'right' })
    await settle()
    const reopened = page.getByRole('menu')
    await reopened.waitFor()
    assert.equal(await reopened.evaluate((el) => el.dataset.leaving), undefined)
    await page.keyboard.press('Escape')
    await reopened.waitFor({ state: 'detached' })
    await page.locator('.ws-commit').first().click({ button: 'right' })
    // Pointer and keyboard share one highlight in menus.
    // It is one ground that glides to the item: wait until it lies exactly on it.
    const lit = (n) =>
      page.waitForFunction((n) => {
        const grounds = document.querySelectorAll('.popup .shared-indicator[data-visible]')
        const item = document.querySelectorAll('.popup [role=menuitem]')[n].getBoundingClientRect()
        const box = grounds[0]?.getBoundingClientRect()
        return grounds.length === 1 && Math.abs(box.top - item.top) < 1 && Math.abs(box.height - item.height) < 1
      }, n)
    await page.getByRole('menuitem').first().hover()
    await lit(0)
    await page.keyboard.press('ArrowDown')
    await lit(1)
    // No item keeps a colour of its own beside the shared ground.
    await settle()
    assert.equal(
      await page
        .getByRole('menuitem')
        .evaluateAll((els) => els.filter((el) => getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)').length),
      0,
    )
    await page.getByRole('menuitem', { name: '在此创建标签…' }).click()
    await page.getByLabel('标签名称').fill('v1.0')
    await button('创建标签').click()
    await page.locator('.ws-commit .chip[data-kind="tag"]').getByText('v1.0').waitFor()
    assert.equal(git('tag', '-l'), 'v1.0')
    // A name that is taken is explained in the form, before anything is sent.
    await page.locator('.ws-commit').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '在此创建标签…' }).click()
    await page.getByLabel('标签名称').fill('v1.0')
    await page.getByText('已有同名标签').waitFor()
    await page.getByLabel('标签名称').fill('main')
    await page.getByText('已有同名分支，标签会与它混淆').waitFor()
    await button('创建标签').click()
    assert.equal(git('tag', '-l'), 'v1.0')
    await button('取消').click()
    // The tag chip in the commit detail opens the tag's own menu.
    await page.locator('.ws-refs .ws-chip-btn').filter({ hasText: 'v1.0' }).click()
    for (const name of ['复制标签名', '复制提交哈希', '删除本地标签…'])
      await page.getByRole('menuitem', { name }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({ state: 'detached' })
    // An exact tag name in the search box opens its commit, like a hash does.
    await page.getByRole('searchbox', { name: '搜索提交信息' }).fill('v1.0')
    await page.keyboard.press('Enter')
    await page.locator('.ws-refs .ws-chip-btn').filter({ hasText: 'v1.0' }).waitFor()
    // The list is not narrowed by the tag name; the commit is selected in it.
    await page.locator('.ws-commit[aria-pressed="true"]').waitFor()
    assert.equal(await page.getByRole('searchbox', { name: '搜索提交信息' }).inputValue(), '')
    // From the sidebar, a tag leads to its commit in the history, also from the changes view.
    await page.keyboard.press('Control+1')
    await page.locator('.ws-commit').first().waitFor({ state: 'hidden' })
    await unfold(page.locator('.sidebar'), '标签')
    await page.locator('.sidebar [data-tip^="v1.0 →"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '在历史中查看' }).click()
    await page.locator('.ws-commit[aria-pressed="true"] .chip[data-kind="tag"]').getByText('v1.0').waitFor()
    await page.keyboard.press('Control+,')
    await button('深色').click()
    await page.locator('html[data-theme=dark]').waitFor()
    await settle()
    await escape()
    await page.locator('.ws-file').first().click()
    await page.locator('.ws-code').waitFor()
    await page.screenshot({ path: '.test-output/history.png' })
    await page.keyboard.press('Control+,')
    await button('浅色').click()
    await settle()
    await escape()
    await page.screenshot({ path: '.test-output/history-light.png' })
    await page.keyboard.press('Control+,')
    await button('深色').click()
    await settle()
    await escape()
    const toggle = page.getByRole('button', { name: '切换侧栏' })
    // Reduced motion keeps colour and opacity transitions, but no transition may move, scale or rotate.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await toggle.hover()
    const reduced = await page
      .locator('.bar button')
      .first()
      .evaluate((el) => ({
        properties: getComputedStyle(el).transitionProperty,
        transform: getComputedStyle(el).transform,
      }))
    assert.ok(reduced.properties.includes('background-color'), reduced.properties)
    assert.ok(!/transform|scale|translate|rotate/.test(reduced.properties), reduced.properties)
    await toggle.hover()
    await page.mouse.down()
    const pressed = () => toggle.evaluate((el) => [getComputedStyle(el).transform, getComputedStyle(el).scale])
    assert.deepEqual(await pressed(), ['none', 'none'], 'a pressed control must not scale under reduced motion')
    await page.mouse.move(0, 0)
    await page.mouse.up()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.mouse.move(0, 0)
    // With motion on, a pressed control sinks in: 0.98 of its size, 0.94 for a small icon button, where less would not show.
    await toggle.hover()
    await page.mouse.down()
    await settle()
    assert.deepEqual(await pressed(), ['none', '0.94'], 'a pressed control sinks in')
    await page.mouse.move(0, 0)
    await page.mouse.up()
    await page.getByRole('button', { name: /^当前分支 main/ }).click()
    await page.getByRole('menuitem', { name: '新建分支…' }).click()
    await page.getByLabel('分支名称').fill('topic')
    await button('创建').click()
    await page.locator('.bar .branch').getByText('topic', { exact: true }).waitFor()
    assert.equal(git('branch', '--show-current'), 'topic')
    await page.locator('.tree').getByText('main', { exact: true }).dblclick()
    await page.locator('.bar .branch').getByText('main', { exact: true }).waitFor()
    assert.equal(git('branch', '--show-current'), 'main')
    // Dialog text is not selectable (the body rule does not reach a dialog in the top layer), but fields are.
    await page.getByRole('button', { name: '添加仓库、分支、工作树或远程' }).click()
    await page.getByRole('menuitem', { name: '新建工作树…' }).click()
    const worktreeDialog = page.getByRole('dialog', { name: '新建工作树' })
    const branchField = worktreeDialog.getByLabel('分支', { exact: true })
    await branchField.waitFor()
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await worktreeDialog.locator('strong').click({ clickCount: 3 })
    await worktreeDialog.locator('p').first().click({ clickCount: 3 })
    assert.equal(await selected(), '')
    assert.equal(await branchField.evaluate((el) => getComputedStyle(el).userSelect), 'text')
    await escape()
  }
  if (part('repos')) {
    // Starts from a clean tree in the dark theme, as the part before leaves them when both run.
    if (process.env.PART === 'repos') {
      git('add', '-A')
      git('commit', '-qm', '启用工作区并补充说明')
      await page.keyboard.press('F5')
      await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
      await page.keyboard.press('Control+,')
      await button('深色').click()
      await page.locator('html[data-theme=dark]').waitFor()
      await settle()
      await escape()
    }
    await choose(second)
    await page.getByRole('button', { name: '添加仓库、分支、工作树或远程' }).click()
    await page.getByRole('menuitem', { name: '打开已有仓库' }).click()
    await current('tools')
    // The repository name changes before its status and workspace have loaded.
    // A repository without commits has no branches yet, and an empty section is left out.
    await page.locator('.repo-node[data-live]').getByText('tools').waitFor()
    await page.locator('.bar .branch').getByText('main').waitFor()
    assert.equal(await page.locator('.repo-node[data-live] .group-wrap').count(), 0)
    await button('工作区').click()
    await guide.getByRole('list').waitFor()
    await guide.locator('[data-next]').getByText('暂存更改').waitFor()
    // A commit held up by a slow hook carries on in the background while another repository opens.
    const repoRows = () => page.locator('.sidebar .repo-row > .tree > button:first-child > span').allTextContents()
    assert.deepEqual(await repoRows(), ['tools', 'demo 工作台'])
    writeFileSync(join(second, 'note.md'), 'x\n')
    writeFileSync(join(second, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nsleep 3\n', { mode: 0o755 })
    await page.keyboard.press('F5')
    await button('全部暂存').first().click()
    await button('全部取消暂存').waitFor()
    await page.getByLabel('提交信息', { exact: true }).filter({ visible: true }).fill('后台提交')
    await page.keyboard.press('Control+Enter')
    await page.locator('.repo-row .tree').getByText('demo 工作台').click()
    await current('demo 工作台')
    const taskButton = page.getByRole('button', { name: /^后台任务 1 个/ })
    await taskButton.click()
    const taskList = page.getByRole('dialog', { name: '后台任务' })
    await taskList.locator('.task-row', { hasText: 'tools' }).getByText('提交').waitFor()
    await page.screenshot({ path: '.test-output/tasks.png' })
    await taskList.waitFor({ state: 'hidden' })
    await taskButton.waitFor({ state: 'hidden' })
    assert.equal(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: second, env, encoding: 'utf8' }).trim(), '后台提交')
    // Opening a repository no longer reorders the list.
    assert.deepEqual(await repoRows(), ['tools', 'demo 工作台'])
    await button('历史').click()
    await page.locator('.repo-row .tree').getByText('demo 工作台').click()
    await current('demo 工作台')
    // Repo switcher: current repo checked, other rows fill in their branch, keyboard and toggle work.
    const trigger = page.locator('[data-switcher-trigger]')
    const switcher = page.getByRole('dialog', { name: '切换仓库' })
    await trigger.click()
    await switcher.waitFor()
    assert.equal(await switcher.getByRole('menuitemradio').count(), 2)
    assert.equal(
      await switcher.getByRole('menuitemradio', { name: /demo 工作台/ }).getAttribute('aria-checked'),
      'true',
    )
    await switcher.getByRole('menuitemradio', { name: /tools/ }).locator('.chip').waitFor()
    await page.screenshot({ path: '.test-output/switcher.png' })
    // The switcher grows out of its button and covers it, so it is closed from the keyboard.
    await page.keyboard.press('Escape')
    await switcher.waitFor({ state: 'detached' })
    await trigger.click()
    await switcher.waitFor()
    await escape()
    await switcher.waitFor({ state: 'detached' })
    assert.equal(await trigger.evaluate((el) => document.activeElement === el), true)
    await trigger.click()
    await switcher.waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('2')
    await current('tools')
    // Choosing a repository plays the switcher's exit; a trigger click before it ends would close it, not reopen it.
    await switcher.waitFor({ state: 'detached' })
    await trigger.click()
    await switcher.getByRole('menuitemradio', { name: /demo 工作台/ }).click()
    await current('demo 工作台')
    await trigger.click()
    await switcher.getByRole('menuitem', { name: /demo 工作台 更多操作/ }).click()
    await page.getByRole('menuitem', { name: '复制路径' }).waitFor()
    await escape()
    // Six repositories bring a search box; a folder that vanished is marked and can be relocated or removed.
    const extras = [1, 2, 3, 4].map((n) => join(base, 'extra' + n))
    for (const dir of extras) {
      mkdirSync(dir)
      execFileSync('git', ['init', '-q'], { cwd: dir, env })
      await choose(dir)
      await page.keyboard.press('Control+O')
      await current(dir.split(/[\\/]/).pop())
    }
    // The workspace's repositories are read in the background, and Windows keeps a folder that a git is running in.
    rmSync(extras[0], { recursive: true, force: true, maxRetries: 10 })
    await page.locator('.sidebar .tree').getByText('extra2').click()
    await current('extra2')
    await page.locator('.sidebar .tree', { hasText: 'extra1' }).getByLabel('目录已移动或删除').waitFor()
    await trigger.click()
    await switcher.waitFor()
    const search = switcher.getByRole('textbox', { name: '搜索仓库' })
    assert.equal(await search.evaluate((el) => document.activeElement === el), true)
    await switcher.getByText('未找到或无法读取').waitFor()
    await switcher.getByRole('button', { name: '重新定位' }).waitFor()
    await search.fill('extra3')
    assert.equal(await switcher.getByRole('menuitemradio').count(), 1)
    await search.fill('zzzz')
    await switcher.getByText('未匹配到仓库').waitFor()
    await search.fill('')
    await page.screenshot({ path: '.test-output/switcher-many.png' })
    await switcher.getByRole('button', { name: '移除' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.sw-row').length === 5)
    await switcher.getByRole('menuitemradio', { name: /demo 工作台/ }).click()
    await current('demo 工作台')
    await button('工作区').click()
    await arrived()
    await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
    // The command palette filters commands and runs the highlighted one.
    await page.keyboard.press('Control+K')
    const palette = page.getByRole('dialog', { name: '命令面板' })
    await palette.getByRole('combobox').fill('历史')
    await palette.getByRole('option').first().waitFor()
    await escape()
    // A hunk can be staged on its own from the diff.
    const before = git('rev-parse', 'HEAD')
    writeFileSync(join(repo, 'index.ts'), 'export const ready = "hunk"\n')
    // The history left open earlier is kept out of sight, with a file of that name in it.
    await page.getByText('index.ts', { exact: true }).filter({ visible: true }).first().click()
    await page.getByRole('button', { name: '暂存此块' }).click()
    await page.locator('.ws-group', { hasText: '已暂存' }).getByText('index.ts').waitFor()
    assert.match(git('diff', '--cached'), /hunk/)
    assert.equal(git('diff'), '')
    assert.equal(git('rev-parse', 'HEAD'), before)
    git('reset', '-q', '--hard')
    await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
    // The sidebar came back from the folding above at the width it had (230px); one step makes it 240.
    await page.getByRole('separator', { name: '调整侧栏' }).press('ArrowRight')
    await page.locator('.nav[style*="240px"]').waitFor()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(840, 610))
    await page.screenshot({ path: '.test-output/narrow.png' })
    // The first close asks what closing should do from then on.
    await button('关闭窗口').click()
    const quit = page.getByRole('dialog').getByRole('button', { name: '退出应用', exact: true })
    await Promise.all([app.waitForEvent('close', { timeout: 9000 }), quit.click()])
    app = null
    await launch()
    await page.locator('html[data-theme=dark] .nav[style*="240px"]').waitFor()
    await page.locator('strong', { hasText: '工作区干净' }).filter({ visible: true }).waitFor()
    // Same branch on two remotes: each row must retain its own full ref and menu.
    const feature = 'feat/workspace-layout'
    git('switch', '-qc', feature)
    for (const remote of ['origin', 'upstream']) {
      git('remote', 'add', remote, second)
      git('update-ref', `refs/remotes/${remote}/${feature}`, 'HEAD^')
    }
    git('branch', `--set-upstream-to=origin/${feature}`)
    // Enough branches for the sidebar to scroll in the small window below.
    for (let i = 0; i < 12; i++) git('branch', `spare-${i}`)
    writeFileSync(join(repo, 'index.ts'), 'export const ready = "preview"\n')
    await page.keyboard.press('F5')
    const activeBranch = page.locator('.sidebar button.active')
    await activeBranch.getByLabel('领先 1').waitFor()
    await unfold(page.locator('.sidebar .repo-node[data-live]'), '远程')
    for (const remote of ['origin', 'upstream']) {
      const block = page.locator('.remote-block').filter({ hasText: remote })
      await block.getByRole('button', { name: `${remote}/${feature} 分支操作` }).waitFor()
      assert.equal(await block.locator('.mid').textContent(), feature)
    }
    await page.keyboard.press('Control+b')
    await page.locator('.nav').waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+b')
    const sidebarHandle = page.getByRole('separator', { name: '调整侧栏' })
    for (let width = 230; width >= 180; width -= 10) {
      await sidebarHandle.press('ArrowLeft')
      await page.locator(`.nav[style*="${width}px"]`).waitFor()
    }
    await resize([760, 510])
    await page.waitForFunction(() => innerWidth <= 760)
    const sidebar = page.locator('.sidebar')
    const tree = sidebar.locator('.side-scroll')
    await tree.evaluate((el) => { el.scrollTop = el.scrollHeight })
    assert.ok(await tree.evaluate((el) => el.scrollTop > 0))
    const stickySearch = sidebar.getByRole('searchbox')
    assert.ok(await stickySearch.evaluate((el) => el.getBoundingClientRect().top >= el.closest('aside').getBoundingClientRect().top))
    await stickySearch.fill('demo')
    assert.equal(await tree.evaluate((el) => el.scrollTop), 0)
    await stickySearch.fill('')
    const menuButton = button(`${feature} 分支操作`)
    await activeBranch.focus()
    await menuButton.focus()
    // It fades in.
    await menuButton.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    assert.equal(await menuButton.evaluate((el) => getComputedStyle(el).opacity), '1')
    assert.ok(await activeBranch.getByLabel('领先 1').isVisible())
    assert.ok(await sidebar.evaluate((el) => el.scrollWidth <= el.clientWidth))
    assert.ok(await activeBranch.evaluate((el) => el.getBoundingClientRect().top >= document.querySelector('.search').getBoundingClientRect().bottom))
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: '复制分支名' }).waitFor()
    await page.keyboard.press('Escape')
    await resize(originalSize)
    await page.keyboard.press('Control+b')
    await page.locator('.nav').waitFor({ state: 'hidden' })
    await page.keyboard.press('Control+b')
    await activeBranch.waitFor()
    await page.keyboard.press('Control+,')
    await button('紧凑').click()
    await page.locator('html[data-density=compact]').waitFor()
    await escape()
    await settle()
    await page.screenshot({ path: '.test-output/workbench-dark.png' })
    await page.keyboard.press('Control+,')
    await button('浅色').click()
    await settle()
    await escape()
    await page.screenshot({ path: '.test-output/workbench.png' })
    await page.keyboard.press(']')
    await page.locator('.ws-code').waitFor()
    // Apply the edit on its parent, where the same line has a different value.
    git('stash', 'push', '-q')
    git('switch', '--detach', '-q', 'HEAD^')
    assert.throws(() => git('stash', 'apply', '-q'), { status: 1 })
    await page.keyboard.press('F5')
    await page.locator('[data-trouble]').first().click()
    const conflict = page.locator('.incidents')
    await conflict.getByText('存在冲突').waitFor()
    // The sheet grows out of its count, with its contents at full width from the start: measure it once grown.
    await conflict.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    assert.ok(await conflict.evaluate((el) => el.scrollWidth <= el.clientWidth))
    // Nothing can be committed until it is resolved, so the form is folded to one line that says so.
    await page.locator('.ws-form-folded').filter({ visible: true }).waitFor()
    assert.equal(await page.getByLabel('提交信息', { exact: true }).filter({ visible: true }).count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log('Electron UI OK:', exe || 'development binary')
  passed = true
} catch (e) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 800))
  throw e
} finally {
  clearInterval(progressTimer)
  // A stuck app must not hang the run, nor survive it: past the limit its process tree is ended, and the run fails.
  if (app) {
    let timer
    const limit = new Promise((r) => {
      timer = setTimeout(() => r(false), 15000)
    })
    const closed = await Promise.race([app.close().then(() => true, () => false), limit])
    clearTimeout(timer)
    if (!closed) {
      killTree(app.process().pid)
      cleanupFailed = true
      console.error('应用没有在限定时间内退出，已结束它的进程树')
    }
  }
  // A cleanup failure is reported and fails the run, but does not replace the test's own result.
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 4 })
  } catch (e) {
    cleanupFailed = true
    console.error('临时目录没有删除:', e.code, base)
  }
  if (cleanupFailed) process.exitCode = 1
  // Playwright can keep the process alive after a pass; exit once the run has passed.
  if (passed) process.exit(process.exitCode ?? 0)
}
