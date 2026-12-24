import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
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
  page.setDefaultTimeout(12000)
  // With both languages on, the secondary line is drawn in the muted span `.bi-sub`.
  await page.getByText('打开一个仓库开始').first().waitFor({ timeout: 15000 })
  await page.locator('.bi-sub', { hasText: 'Open a repository to start' }).first().waitFor({ timeout: 15000 })

  // A prompt's text is filled from its variables: no `{name}` placeholder may reach the screen (the clone form's address hint once did).
  await page.getByRole('button', { name: /添加仓库、分支、工作树或远程/ }).first().click()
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

  // English alone: no Chinese may be left anywhere, in a repository whose own names are all English.
  await pickSecondary('不显示')
  await primaryGroup.getByRole('button', { name: 'English', exact: true }).click()
  await page.locator('.settings-nav').getByRole('button', { name: /^Language$/ }).waitFor()
  const left = new Map()
  const look = async (where) => {
    await page.locator('.skeleton, .hx-skeleton').first().waitFor({ state: 'detached' }).catch(() => {})
    const found = await page.evaluate(() => {
      const cjk = /[\u4e00-\u9fff]/
      const out = []
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      // A language is always listed by its own name.
      while (walk.nextNode()) if (cjk.test(walk.currentNode.data) && walk.currentNode.data.trim() !== '中文') out.push(walk.currentNode.data.trim())
      for (const el of document.querySelectorAll('*'))
        for (const name of ['aria-label', 'title', 'placeholder', 'data-tip', 'alt', 'aria-description', 'aria-valuetext'])
          if (cjk.test(el.getAttribute(name) ?? '')) out.push(name + '=' + el.getAttribute(name))
      return out
    })
    for (const text of found) if (!left.has(text)) left.set(text, where)
  }
  for (const section of await page.locator('.settings-nav button').all()) {
    await section.click()
    await look('settings ' + (await section.innerText()))
  }
  const esc = async () => {
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
  }
  await esc()
  await look('welcome')
  const repo = join(base, 'demo')
  mkdirSync(repo)
  const git = (...args) => execFileSync('git', args, { cwd: repo, env: { ...env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' }, stdio: 'pipe' })
  git('init', '-q')
  // Old enough for long relative times, which are what a fixed-width column has to hold in both languages.
  for (const [i, minutes] of [6 * 24 * 60, 23 * 60, 59].entries()) {
    writeFileSync(join(repo, 'readme.md'), `step ${i + 1}\n`)
    git('add', '.')
    env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = new Date(Date.now() - minutes * 60_000).toISOString()
    git('commit', '-qm', `change ${i + 1}`)
  }
  // A commit only `topic` has, so the list of unmerged commits shows its time too.
  const side = String(git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'side change')).trim()
  delete env.GIT_AUTHOR_DATE
  delete env.GIT_COMMITTER_DATE
  git('branch', 'topic', side)
  git('tag', 'v1')
  git('remote', 'add', 'origin', join(base, 'none.git'))
  writeFileSync(join(repo, 'readme.md'), 'edited\n')
  git('stash')
  writeFileSync(join(repo, 'readme.md'), 'edited again\n')
  writeFileSync(join(repo, 'new.md'), 'new\n')
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, repo)
  await page.keyboard.press('Control+o')
  await page.locator('.ws-change').first().waitFor()
  await look('working tree')
  await page.locator('.ws-change .ws-main').first().click({ button: 'right' })
  await page.getByRole('menu').first().waitFor()
  await look('file menu')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+2')
  await page.getByTestId('history-row').first().waitFor()
  await page.getByTestId('history-row').first().click()
  await look('history')
  await page.getByTestId('history-row').first().click({ button: 'right' })
  await page.getByRole('menu').first().waitFor()
  await look('commit menu')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+3')
  await page.locator('.in-activity').first().waitFor()
  await look('insights')
  await page.keyboard.press('Control+k')
  await page.locator('dialog[open]').waitFor()
  await look('palette')
  await esc()
  await page.keyboard.press('Control+Shift+O')
  await page.locator('.ov-head').first().waitFor()
  await look('overview')
  await page.keyboard.press('Control+Shift+O')
  await page.locator('[data-switcher-trigger]').click()
  await look('repository switcher')
  assert.deepEqual([...left].map(([text, where]) => `${where}: ${text}`), [], '英文界面里还有中文')

  // Back to both languages: the time of a history row stays on its one line, inside its column.
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Settings/ }).first().click()
  await page.locator('.settings-nav').getByRole('button', { name: /^Language$/ }).click()
  await primaryGroup.getByRole('button', { name: '中文', exact: true }).click()
  await pickSecondary('English')
  await esc()
  await page.keyboard.press('Control+2')
  await page.locator('.ws-commit-time .bi-sub').first().waitFor()
  // The history rows and the rows of commits not merged yet.
  const oneLine = async (shot) => {
    const times = await page.locator('.ws-commit-time, .hx-unmerged-row small:last-child').evaluateAll((els) =>
      els.map((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        const tops = [...range.getClientRects()].map((r) => r.top + r.height / 2)
        return { text: el.innerText, wrapped: Math.max(...tops) - Math.min(...tops) > 6, spill: el.scrollWidth - el.clientWidth }
      }),
    )
    await page.screenshot({ path: `.test-output/${shot}.png` })
    assert.equal(times.length, 5, '应有四条历史和一条未合并提交')
    assert.deepEqual(times.filter((t) => t.wrapped || t.spill > 0), [], '历史面板的时间折行或超出所在列')
  }
  await page.getByTestId('unmerged-row').waitFor()
  await oneLine('language-history')
  // A narrow list keeps the main language only.
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.unmaximize()
    win.setSize(840, 610)
  })
  await page.locator('.ws-commit-time .bi-sub').first().waitFor({ state: 'hidden' })
  await oneLine('language-history-narrow')
  console.log('双语显示 e2e OK：默认双语、副语言关闭、切换主语言、互换主副语言并保存、历史时间单行')
} finally {
  await app.close().catch(() => {})
  rmSync(base, { recursive: true, force: true })
}
