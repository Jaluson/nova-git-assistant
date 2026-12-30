// What Git does by force, from the menus: a hard reset keeps what it overwrites, and an unmerged branch is deleted
// only after being named as such.
import assert from 'node:assert/strict'
import { menuEntries } from './menu.mjs'
import { until, withApp } from './app.mjs'

await withApp(
  'destructive',
  ({ git, put, commit }) => {
    commit('first', { 'a.txt': 'one\n' })
    git('switch', '-qc', 'open')
    commit('unmerged work', { 'b.txt': 'b\n' })
    git('switch', '-q', '-')
    commit('second', { 'a.txt': 'two\n' })
    put('a.txt', 'edited\n')
  },
  async ({ page, git, get, shot, confirm }) => {
    await page.locator('.sidebar .tree > button', { hasText: 'open' }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /删除分支/ }).click()
    await page.getByRole('dialog', { name: '请确认' }).getByText(/unmerged work/).waitFor()
    await shot('force-delete')
    await confirm(/强制删除未合并的分支/)
    await until(() => !git('branch', '--list', 'open'), '分支已删除')

    await page.keyboard.press('Control+2')
    const first = page.locator('.ws-commit', { hasText: 'first' }).last()
    await first.click({ button: 'right' })
    const entry = (await menuEntries(page)).find((t) => t.includes('硬重置'))
    assert.ok(entry, '提交菜单里应有硬重置')
    for (const name of entry.split(' › ')) await page.getByRole('menuitem', { name }).last().click()
    await page.getByRole('dialog', { name: '请确认' }).waitFor()
    await shot('hard-reset')
    await confirm(/硬重置当前分支/)
    await until(() => git('log', '-1', '--format=%s') === 'first', '分支已重置')
    assert.equal(get('a.txt'), 'one\n')
  },
)
