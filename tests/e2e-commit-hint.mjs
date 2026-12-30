// The foot of the commit form: the hint of the commit button lists what would be staged, the tools beside it keep one line
// at the usual height, and once the last commit is pushed it says that a force push has to follow an amend.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { until, withApp } from './app.mjs'

await withApp(
  'commit-hint',
  ({ base, git, put, commit }) => {
    commit('first', { 'src/main/a.txt': 'one\n' })
    git('init', '-q', '--bare', join(base, 'origin.git'))
    git('remote', 'add', 'origin', join(base, 'origin.git'))
    put('src/main/a.txt', 'two\n')
    for (let i = 10; i < 23; i++) put(`src/renderer/new-${i}.txt`, 'new\n')
  },
  async ({ base, page, git, shot, confirm }) => {
    const go = page.locator('.ws-split > .primary').first()
    const check = page.locator('.ws-form-foot .ws-check')
    const box = check.getByRole('checkbox')
    await go.waitFor()
    // The second language is off until it is picked in the settings.
    await page.keyboard.press('Control+,')
    await page.locator('.settings-nav').getByRole('button', { name: '语言' }).click()
    const trigger = page.locator('.settings-row', { hasText: '副语言' }).locator('button.select-trigger')
    await trigger.click()
    await page.locator(`[id="${await trigger.getAttribute('popovertarget')}"]`).getByRole('option', { name: /^English/ }).click()
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
    assert.ok(await box.isEnabled(), '未推送的提交可以修改')
    // The tools of the foot stay one line at the usual control height, however wide the form is.
    const heights = await page.locator('.ws-form-foot > :is(.ws-check, button.secondary)').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))
    const usual = await page.locator('.ws-form-foot > button.ws-form-more').evaluate((el) => el.getBoundingClientRect().width)
    for (const height of heights) assert.ok(Math.abs(height - usual) < 1, `底部控件应为常规高度：${heights.join(' / ')}`)

    await go.hover()
    const hint = page.locator('.ui-tip .ui-tip-detail')
    await hint.waitFor()
    assert.equal(await hint.locator('strong').innerText(), '提交')
    assert.equal(await hint.locator('.ui-tip-head small').innerText(), 'Commit')
    assert.equal(await hint.locator('li').count(), 12)
    const first = hint.locator('li').first()
    assert.deepEqual(await first.locator('b, span, small').allInnerTexts(), ['M', 'a.txt', 'src/main/'])
    assert.match(await hint.locator('p').innerText(), /另有 2 个文件/)
    await shot('commit-hint')

    git('push', '-q', '-u', 'origin', 'HEAD')
    const hub = join(base, 'origin.git')
    await page.mouse.move(0, 0)
    await page.keyboard.press('F5')
    await page.locator('.statusbar').getByText('已同步').waitFor()
    assert.ok(await box.isEnabled(), '已推送的提交也可以修改')
    await box.check()
    await page.getByTestId('amend-preview').getByText(/上次提交已推送/).waitFor()
    const message = page.getByRole('textbox', { name: '提交信息' })
    await until(async () => (await message.inputValue()) === 'first', '预填上次的提交信息')
    await message.fill('first, amended')
    await shot('commit-amend-pushed')
    await page.keyboard.press('Control+Enter')
    await until(() => git('log', '-1', '--format=%s') === 'first, amended', '已修改提交')

    // The branch has diverged, once the app has read so: its menu offers the force push the warning spoke of.
    await page.locator('.sidebar .tree > button', { hasText: 'main' }).first().getByText('↓1').waitFor()
    await page.locator('.sidebar').getByText('main', { exact: true }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /强制推送到 origin\/main/ }).click()
    const form = page.getByRole('dialog', { name: /强制推送/ })
    await form.getByRole('button', { name: '强制推送' }).click()
    await confirm(/强制推送分支/)
    await until(() => git('--git-dir', hub, 'rev-parse', 'main') === git('rev-parse', 'HEAD'), '远程已被覆盖')
  },
)
