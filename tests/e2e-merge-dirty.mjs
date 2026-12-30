// With uncommitted changes to tracked files the merge window says so at once and cannot be confirmed.
import assert from 'node:assert/strict'
import { until, withApp } from './app.mjs'

await withApp(
  'merge-dirty',
  ({ commit, git, put }) => {
    commit('base', { 'a.txt': 'a\n' })
    git('switch', '-qc', 'feature')
    commit('feature work', { 'b.txt': 'b\n' })
    git('switch', '-q', 'main')
    put('a.txt', 'changed\n')
  },
  async ({ page, git }) => {
    await page.locator('.sidebar').getByText('feature', { exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: /合并/ }).first().click()
    const dialog = page.getByRole('dialog', { name: /^合并 feature 到 main$/ })
    await dialog.getByRole('alert').getByText('合并前请先提交或储藏已跟踪文件的更改').waitFor()
    const confirm = dialog.getByRole('button', { name: '合并 1 个提交', exact: true })
    await confirm.waitFor()
    assert.equal(await confirm.isDisabled(), true)

    // The window follows the files: with the change gone the merge can go ahead.
    git('checkout', '-q', '--', 'a.txt')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.keyboard.press('F5')
    await page.locator('.ws-change').waitFor({ state: 'detached' })
    await page.locator('.sidebar').getByText('feature', { exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: /合并/ }).first().click()
    await confirm.waitFor()
    await until(async () => !(await confirm.isDisabled()), 'the merge to be allowed')
    assert.equal(await dialog.getByRole('alert').count(), 0)
    await confirm.click()
    await dialog.waitFor({ state: 'detached' })
    await until(() => git('log', '-1', '--format=%s', 'HEAD') === 'feature work', 'the branch to be merged')
  },
)
