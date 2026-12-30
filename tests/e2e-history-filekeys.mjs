// H and B in the history open the file that the commit details show, without a path filter to name it first.
import { until, withApp } from './app.mjs'

await withApp(
  'history-filekeys',
  ({ commit }) => {
    commit('add notes', { 'notes.txt': 'one\n' })
    commit('edit notes', { 'notes.txt': 'one\ntwo\n' })
  },
  async ({ page }) => {
    await page.locator('.ws-root').waitFor()
    const row = page.getByTestId('history-row').filter({ hasText: 'edit notes' })
    await until(async () => {
      await page.keyboard.press('Control+2')
      return row.isVisible()
    }, 'the history to show')
    await row.click()
    await page.locator('.ws-diff').getByText('two').first().waitFor()

    await row.press('h')
    const history = page.getByTestId('file-history')
    await history.getByText('add notes').first().waitFor()
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'detached' })

    await row.click()
    await page.locator('.ws-diff').getByText('two').first().waitFor()
    await row.press('b')
    await page.locator('.hx-blame-row').first().waitFor()
  },
)
