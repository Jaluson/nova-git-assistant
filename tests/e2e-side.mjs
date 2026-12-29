// The sidebar opens again at the width it had before it was folded away, and a shortcut pressed while a dialog is still
// playing its exit animation still runs.
import assert from 'node:assert/strict'
import { until, withApp } from './app.mjs'

await withApp(
  'side',
  ({ commit }) => {
    for (let i = 0; i < 3; i++) commit(`commit ${i}`, { [`f${i}.txt`]: `line ${i}\n` })
  },
  async ({ page }) => {
    const divider = page.getByRole('separator', { name: '调整侧栏' })
    const nav = page.locator('.nav')
    const width = () => nav.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    const folded = () => nav.evaluate((el) => el.hasAttribute('data-collapsed'))
    await divider.waitFor()

    // (a) A width other than the default survives a fold and a reopen.
    const before = await width()
    await divider.focus()
    await page.keyboard.press('ArrowLeft')
    await until(async () => (await width()) === before - 10, 'the sidebar to narrow by one step')
    const set = await width()
    assert.notEqual(set, 240, 'the width must differ from the default the fallback gives')
    await page.keyboard.press('Control+b')
    await until(folded, 'the sidebar to fold away')
    await page.waitForTimeout(400)
    await page.keyboard.press('Control+b')
    await until(async () => !(await folded()), 'the sidebar to open again')
    await until(async () => (await width()) === set, 'the sidebar to open at its width')
    assert.equal(await width(), set, '重新打开的侧栏宽度应与收起前相同')

    // (b) Escape starts the settings dialog's exit; Control+2 pressed on that frame still opens the history.
    await page.keyboard.press('Control+,')
    await page.locator('dialog[open]').first().waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+2')
    await page.getByTestId('history-row').first().waitFor()
    assert.ok((await page.getByTestId('history-row').count()) > 0, '历史视图应显示提交行')
  },
)
