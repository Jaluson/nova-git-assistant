import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

// A fresh profile with no seeded prefs: the app starts with its defaults (主语言 中文, 副语言 English).
const base = mkdtempSync(join(tmpdir(), 'nova-lang-')),
  profile = join(base, 'profile')
mkdirSync(profile)
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^GIT_|^ELECTRON_RUN_AS_NODE/i.test(key)),
)
Object.assign(env, {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(base, 'config'),
  GIT_CEILING_DIRECTORIES: base,
})
writeFileSync(env.GIT_CONFIG_GLOBAL, '[init]\n defaultBranch=main\n')
mkdirSync('.test-output', { recursive: true })

const exe = process.argv[2]
const app = await electron.launch({
  executablePath: exe ? resolve(exe) : undefined,
  args: [`--user-data-dir=${profile}`, ...(exe ? [] : ['.'])],
  env,
  timeout: 18000,
})

// The saved prefs live in the profile's config file; poll briefly for the write to land.
async function savedPrefs(expected) {
  const file = join(profile, 'nova.json')
  for (let i = 0; i < 50; i++) {
    try {
      const prefs = JSON.parse(readFileSync(file, 'utf8')).prefs
      if (Object.entries(expected).every(([k, v]) => prefs[k] === v)) return prefs
    } catch {}
    await new Promise((r) => setTimeout(r, 100))
  }
  return JSON.parse(readFileSync(file, 'utf8')).prefs
}

try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // With both languages on, the secondary line is drawn in the muted span `.bi-sub`.
  await page.getByText('本地优先的 Git 工作台').first().waitFor({ timeout: 15000 })
  await page.locator('.bi-sub', { hasText: 'local-first Git workbench' }).first().waitFor({ timeout: 15000 })

  // A prompt's text is filled from its variables: no `{name}` placeholder may reach the screen (the clone form's address hint once did).
  await page.getByRole('button', { name: /添加或克隆仓库/ }).first().click()
  await page.getByRole('menuitem', { name: /克隆/ }).click()
  const clone = page.getByRole('dialog', { name: /克隆仓库/ })
  await clone.getByText('使用 HTTPS、SSH 或本地路径').first().waitFor()
  assert.doesNotMatch(await clone.innerText(), /\{\w+\}/)
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: /^设置/ }).first().click()
  await page.locator('.settings-nav').waitFor()
  await page.locator('.settings-nav').getByRole('button', { name: /^语言/ }).click()

  // 副语言 is a custom select. Its trigger's label follows the primary language, so find the row by either name.
  const secondaryRow = page.locator('.settings-row', { hasText: /副语言|Secondary language/ })
  const pickSecondary = async (optionPrefix) => {
    await secondaryRow.locator('button.select-trigger').click()
    const listId = await secondaryRow.locator('button.select-trigger').getAttribute('popovertarget')
    await page.locator(`[id="${listId}"]`).getByRole('option', { name: new RegExp('^' + optionPrefix) }).click()
  }
  const primaryGroup = page.getByRole('group', { name: /主语言|Primary language/ })

  // 副语言 关闭: only the primary language is left on screen.
  await pickSecondary('不显示')
  await page.waitForFunction(() => document.querySelectorAll('.bi-sub').length === 0)
  assert.equal((await savedPrefs({ secondaryLang: 'off' })).secondaryLang, 'off')

  // 主语言 English: the navigation is now English, with no secondary line.
  await primaryGroup.getByRole('button', { name: 'English', exact: true }).click()
  await page.locator('.settings-nav').getByRole('button', { name: /^Language$/ }).waitFor()

  // 副语言 中文 under English: Chinese is now the secondary line.
  await pickSecondary('中文')
  await page.locator('.settings-nav').getByRole('button', { name: /Language/ }).filter({ hasText: '语言' }).waitFor()

  // 互换主副语言 swaps them: 中文 primary, English secondary.
  await page.getByRole('button', { name: /互换主副语言|Swap primary/ }).click()
  await secondaryRow.locator('button.select-trigger').filter({ hasText: 'English' }).waitFor()
  const prefs = await savedPrefs({ primaryLang: 'zh', secondaryLang: 'en' })
  assert.equal(prefs.primaryLang, 'zh')
  assert.equal(prefs.secondaryLang, 'en')

  await page.screenshot({ path: '.test-output/language.png' })
  console.log('双语显示 e2e OK：默认双语、副语言关闭、切换主语言、互换主副语言并保存')
} finally {
  await app.close().catch(() => {})
  rmSync(base, { recursive: true, force: true })
}
