import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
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
writeFileSync(join(repo, '说明.md'), '# 示例\n')
const exe = process.argv[2]
let app, page
const errors = []
async function launch() {
  app = await electron.launch({
    executablePath: exe ? resolve(exe) : undefined,
    args: [`--user-data-dir=${profile}`, ...(exe ? [] : ['.'])],
    env,
    timeout: 18000,
  })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
}
const button = (name) => page.getByRole('button', { name, exact: true }).first()
async function choose(dir) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, dir)
}
try {
  await launch()
  await choose(repo)
  await button('打开已有仓库').click()
  await page.getByText('index.ts', { exact: true }).first().click()
  await page
    .getByText(/ready = true/)
    .first()
    .waitFor()
  assert.equal(await page.locator('.bar').evaluate((el) => getComputedStyle(el).userSelect), 'none')
  assert.equal(await page.locator('textarea').evaluate((el) => getComputedStyle(el).userSelect), 'text')
  await page.getByTitle('设置', { exact: true }).click()
  await page.locator('select').first().selectOption('light')
  await page.locator('html[data-theme=light]').waitFor()
  await page.keyboard.press('Escape')
  await page.screenshot({ path: '.test-output/light.png' })
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 })
  })
  await button('丢弃更改').click()
  await page
    .locator('.alert')
    .getByText(/操作已取消/)
    .waitFor()
  assert.match(git('diff'), /ready = true/)
  await page.getByTitle('关闭错误').click()
  await button('全部暂存').first().click()
  await button('全部取消暂存').waitFor()
  await page.locator('textarea').fill('启用工作区')
  await page.keyboard.press('Control+Enter')
  await page.getByText('工作区干净').waitFor()
  assert.equal(git('log', '-1', '--format=%s'), '启用工作区')
  await button('历史').click()
  await page.locator('.ws-commit').first().click()
  await page.getByTitle('设置', { exact: true }).click()
  await page.locator('select').first().selectOption('dark')
  await page.locator('html[data-theme=dark]').waitFor()
  await page.keyboard.press('Escape')
  await page.screenshot({ path: '.test-output/history.png' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(
    await page
      .locator('.bar button')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
  )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  assert.notEqual(
    await page
      .locator('.bar button')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
  )
  await page.getByTitle('新建分支').click()
  await page.getByLabel('分支名称').fill('topic')
  await button('确认').click()
  await page.locator('.statusbar').getByText('topic', { exact: true }).waitFor()
  assert.equal(git('branch', '--show-current'), 'topic')
  await page.locator('.tree').getByText('main', { exact: true }).dblclick()
  await page.locator('.statusbar').getByText('main', { exact: true }).waitFor()
  assert.equal(git('branch', '--show-current'), 'main')
  await choose(second)
  await page.getByTitle('添加或克隆').click()
  await page.getByRole('menuitem', { name: '打开已有仓库' }).click()
  await page.locator('.repo').getByText('tools').waitFor()
  await page.locator('.tree').getByText('demo 工作台').click()
  await page.locator('.repo').getByText('demo 工作台').waitFor()
  await button('工作区').click()
  await page.getByText('工作区干净').waitFor()
  await page.getByRole('separator', { name: '调整侧栏' }).press('ArrowRight')
  await page.locator('.nav[style*="240px"]').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(840, 610))
  await page.screenshot({ path: '.test-output/narrow.png' })
  await app.close()
  app = null
  await launch()
  await page.locator('html[data-theme=dark] .nav[style*="240px"]').waitFor()
  await page.getByText('工作区干净').waitFor()
  assert.deepEqual(errors, [])
  console.log('Electron UI OK:', exe || 'development binary')
} catch (e) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(0, 800))
  throw e
} finally {
  if (app) await app.close()
  rmSync(base, { recursive: true, force: true, maxRetries: 4 })
}
