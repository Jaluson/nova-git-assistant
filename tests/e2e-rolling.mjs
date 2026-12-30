// A count rolls when it changes, and only then: its text is always just the number there is.
import assert from 'node:assert/strict'
import { until, withApp } from './app.mjs'

await withApp(
  'rolling',
  ({ commit, put }) => {
    commit('base', { 'a.txt': 'a\n', 'b.txt': 'b\n' })
    put('a.txt', 'a changed\n')
    put('b.txt', 'b changed\n')
  },
  async ({ page, git }) => {
    const badge = page.locator('.bar .badge > .rolling').first()
    await until(async () => (await badge.textContent()) === '2', 'two changes to be counted')
    // Notes every number that is given a way out, as it happens: it is gone again within a fraction of a second.
    await page.evaluate(() => {
      window.rolled = []
      new MutationObserver((records) => {
        for (const { target } of records) if (target.dataset.was) window.rolled.push(target.dataset.was + '>' + target.textContent)
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-was'] })
    })

    git('checkout', '-q', '--', 'b.txt')
    await page.keyboard.press('F5')
    await until(async () => (await badge.textContent()) === '1', 'one change to be left')
    assert.ok((await page.evaluate(() => window.rolled)).includes('2>1'), 'the number before rolls away')
    await until(async () => (await page.locator('.rolling[data-was]').count()) === 0, 'the roll to end')

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(() => (window.rolled = []))
    git('checkout', '-q', '--', 'a.txt')
    await page.keyboard.press('F5')
    await page.locator('.bar .badge > .rolling').first().waitFor({ state: 'detached' })
    await page.evaluate(() => new Promise(requestAnimationFrame))
    assert.deepEqual(await page.evaluate(() => window.rolled), [], 'nothing rolls with motion reduced')
  },
)
