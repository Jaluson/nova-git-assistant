import { seedProfile } from './profile.mjs'
// End-to-end check of closing workspace tabs: the button on the tab, the middle click and the tab's menu; the
// repositories stay, a tab comes back when one of them is opened, and closing the last one leads to the overview.
import { electron } from './fixtures/electron.mjs'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const base = mkdtempSync(join(tmpdir(), 'nova-close-space-')),
  profile = join(base, 'profile')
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
mkdirSync('.test-output', { recursive: true })
const repos = [['alpha'], ['beta', '甲'], ['gamma', '乙']].map(([name, group], i) => {
  execFileSync('git', ['init', '-q', name], { cwd: base, env })
  return { id: `00000000-0000-4000-8000-00000000000${i}`, name, path: join(base, name), star: false, ...(group && { group }) }
})
seedProfile(profile, { repos, active: repos[0].id, tabs: [repos[0].id] })

let app, page
const errors = []
async function launch() {
  app = await electron.launch({ args: [`--user-data-dir=${profile}`, '.'], env, timeout: 18000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
}
const names = () => page.locator('.tab:not([data-ghost]) strong').allTextContents()
const tabs = async (...expected) => {
  await page.waitForFunction(
    (want) => [...document.querySelectorAll('.tab:not([data-ghost]) strong')].map((e) => e.textContent).join() === want,
    expected.join(),
  )
  assert.deepEqual(await names(), expected)
}
const tab = (name) => page.locator('.tab', { has: page.locator(`strong[data-text="${name}"]`) })
const open = () => page.locator('.tab[data-open] strong')
const shut = (name) => page.getByRole('button', { name: `关闭 ${name} 标签` }).click()
try {
  await launch()
  await tabs('默认', '甲', '乙')
  await page.screenshot({ path: '.test-output/space-close.png' })
  // Closing the workspace on screen shows the next one.
  await shut('默认')
  await tabs('甲', '乙')
  await open().getByText('甲').waitFor()
  // The middle button closes one that is not on screen.
  await tab('乙').click({ button: 'middle' })
  await tabs('甲')
  // What is closed stays closed after a restart, and its repositories are still listed.
  await app.close()
  await launch()
  await tabs('甲')
  assert.equal(JSON.parse(readFileSync(join(profile, 'nova.json'), 'utf8')).repos.length, 3)

  // Opening one of its repositories brings a tab back.
  await page.locator('[data-switcher-trigger]').click()
  await page.getByRole('dialog', { name: '切换仓库' }).getByText('gamma', { exact: true }).click()
  await tabs('甲', '乙')
  await open().getByText('乙').waitFor()

  // The menu of a tab closes it too; the last one leaves the overview, which still has everything.
  await tab('乙').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '关闭标签' }).click()
  await tabs('甲')
  // Ctrl+W closes the one on screen.
  await page.keyboard.press('Control+w')
  await tabs()
  const overview = page.getByRole('region', { name: '工作空间总览' })
  await overview.locator('tbody tr:not(.ov-ws)').nth(2).waitFor()
  await overview.locator('tbody tr:not(.ov-ws) strong', { hasText: 'alpha' }).click()
  await tabs('默认')
  assert.deepEqual(errors, [])
} finally {
  await app?.close().catch(() => {})
  rmSync(base, { recursive: true, force: true, maxRetries: 5 })
}
