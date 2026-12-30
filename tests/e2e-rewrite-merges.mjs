// The rebase panel over a range with a merge: the merge is marked, cannot be folded, and is kept when a commit under
// it is reworded.
import assert from 'node:assert/strict'
import { contextClick } from './fixtures/big-repo.mjs'
import { until, withApp } from './app.mjs'

await withApp(
  'rewrite-merges',
  ({ git, commit }) => {
    commit('base', { 'a.txt': 'a\n' })
    commit('below', { 'b.txt': 'b\n' })
    git('switch', '-qc', 'side')
    commit('on side', { 's.txt': 's\n' })
    git('switch', '-q', '-')
    commit('on main', { 'm.txt': 'm\n' })
    git('merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  },
  async ({ page, git, shot }) => {
    await page.keyboard.press('Control+2')
    await contextClick(page, page.locator('.ws-commit', { hasText: 'below' }).last(), '从此处交互式变基…')
    const panel = page.getByTestId('rebase-panel')
    const rows = panel.getByTestId('rebase-row')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 4)
    const merge = rows.filter({ hasText: 'merge side' })
    await merge.getByText('合并', { exact: true }).waitFor()
    // Nothing to move it over without breaking the merge.
    assert.ok(await merge.getByRole('button', { name: /上移/ }).isDisabled())
    await merge.focus()
    // F folds a commit into the one before; a merge stays as it is.
    await page.keyboard.press('f')
    await shot('rewrite-merges')
    await rows.filter({ hasText: 'below' }).focus()
    await page.keyboard.press('r')
    await panel.getByRole('textbox', { name: /below 的新说明/ }).fill('below, reworded')
    await page.getByTestId('rebase-run').click()
    const ask = page.getByRole('dialog', { name: '请确认' })
    await ask.getByRole('button', { name: /确认|执行/ }).click()
    await until(() => git('log', '--format=%s').includes('below, reworded'), '已改说明')
    assert.equal(git('log', '-1', '--format=%s'), 'merge side')
    assert.equal(git('rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3)
  },
)
