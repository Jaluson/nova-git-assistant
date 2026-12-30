import { seedProfile } from './profile.mjs'
// End-to-end check of adding many repositories at once: the welcome page, the sidebar and the switcher each offer
// the folder scan, and what is ticked in its list is added.
import { electron } from './fixtures/electron.mjs'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const base = mkdtempSync(join(tmpdir(), 'nova-scan-ui-')),
  profile = join(base, 'profile'),
  projects = join(base, 'projects')
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^GIT_|^ELECTRON_RUN_AS_NODE/i.test(key)),
)
Object.assign(env, {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(base, 'config'),
  GIT_CEILING_DIRECTORIES: base,
})
writeFileSync(env.GIT_CONFIG_GLOBAL, '[init]\n defaultBranch=main\n')
mkdirSync(profile)
seedProfile(profile)
mkdirSync(projects)
mkdirSync('.test-output', { recursive: true })
for (const name of ['alpha', 'beta', 'gamma']) execFileSync('git', ['init', '-q', name], { cwd: projects, env })

let app
const errors = []
try {
  app = await electron.launch({ args: [`--user-data-dir=${profile}`, '.'], env, timeout: 18000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, projects)
  const scan = page.getByRole('dialog', { name: '扫描添加仓库' })
  const close = async () => {
    await scan.getByRole('button', { name: '关闭', exact: true }).last().click()
    await scan.waitFor({ state: 'detached' })
  }

  const card = page.locator('.welcome-cards button', { hasText: '扫描添加仓库' })
  await card.and(page.locator(':enabled')).waitFor()
  await page.screenshot({ path: '.test-output/scan-welcome.png' })
  await card.click()
  await scan.getByText('找到 3 个仓库').waitFor()
  // Everything new is ticked to begin with; what is unticked stays out.
  await scan.getByRole('checkbox', { name: /^gamma/ }).uncheck()
  await scan.getByRole('button', { name: '添加 2 个仓库' }).click()
  await page.getByText('已添加 2 个仓库').waitFor()
  // The first of them opens at once; the sidebar lists what was added.
  const rows = page.locator('.sidebar .repo-row > .tree > button:first-child > span')
  await rows.nth(1).waitFor()
  assert.deepEqual(await rows.allTextContents(), ['alpha', 'beta'])

  // With a repository open, the same is one step from the sidebar and from the switcher.
  await page.locator('.sidebar').getByRole('button', { name: '添加仓库、分支、工作树或远程' }).click()
  await page.getByRole('menuitem', { name: '扫描文件夹添加仓库' }).click()
  await scan.getByText('其中 2 个已在列表中').waitFor()
  await scan.getByRole('button', { name: '取消', exact: true }).click()
  await scan.waitFor({ state: 'detached' })

  await page.locator('[data-switcher-trigger]').click()
  await page.getByRole('dialog', { name: '切换仓库' }).getByRole('menuitem', { name: '扫描文件夹添加仓库' }).click()
  await scan.getByRole('button', { name: '添加 1 个仓库' }).click()
  await scan.waitFor({ state: 'detached' })
  await page.locator('.sidebar .repo-row').getByText('gamma', { exact: true }).waitFor()

  // Nothing left to add: the list says so and only offers to close.
  await page.locator('[data-switcher-trigger]').click()
  await page.getByRole('dialog', { name: '切换仓库' }).getByRole('menuitem', { name: '扫描文件夹添加仓库' }).click()
  await scan.getByText('找到的仓库都已在列表中。').waitFor()
  await close()
  assert.deepEqual(errors, [])
} finally {
  await app?.close().catch(() => {})
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
}
