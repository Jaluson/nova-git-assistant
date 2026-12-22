// End-to-end check of settling conflicts block by block, and of bringing back discarded changes and lost commits.
import assert from 'node:assert/strict'
import { until, withApp } from './app.mjs'

const doc = (a, b, c = 'end') => ['# Notes', '', 'intro', a, ...Array.from({ length: 30 }, (_, i) => `line ${i + 1}`), b, 'outro', c, ''].join('\n')

await withApp(
  'recover',
  ({ commit, git }) => {
    commit('base', { 'notes.md': doc('title', 'summary'), 'gone.txt': 'gone\n', 'z.txt': 'z\n' })
    git('switch', '-qc', 'topic')
    commit('topic work', { 'notes.md': doc('title from topic', 'summary from topic'), 'gone.txt': 'gone but edited\n' })
    git('switch', '-q', 'main')
    git('rm', '-q', 'gone.txt')
    commit('main work', { 'notes.md': doc('title from main', 'summary from main') })
    try {
      git('merge', 'topic')
    } catch {
      // Stops at the conflicts.
    }
  },
  async ({ page, git, get, put, commit, shot, confirm }) => {
    const change = (file) => page.locator('.ws-change', { hasText: file }).first()
    const sides = page.getByTestId('conflict-sides')
    const result = page.getByTestId('conflict-result')
    const left = page.getByTestId('conflict-left')
    const save = page.getByRole('button', { name: '保存并标记为已解决' })

    // ---- block by block ------------------------------------------------------------------------------------------
    await change('notes.md').locator('.ws-main').click()
    await left.getByText('还剩 2 / 2 处冲突').waitFor()
    assert.match(await sides.innerText(), /main（当前）[\s\S]*topic（并入）/, '两栏以分支名称标明')
    assert.equal(await save.isDisabled(), true, '有未选定的冲突时不能保存')
    await shot('conflict-open')
    await page.getByRole('button', { name: '第 1 处冲突：选用 topic（并入）' }).click()
    await left.getByText('还剩 1 / 2 处冲突').waitFor()
    // The view moved on to the second conflict: take both versions, topic first.
    await until(() => sides.locator('[data-block="1"]').getAttribute('data-current'), '跳到下一处冲突')
    await page.getByRole('button', { name: '第 2 处冲突：选用 topic（并入）' }).click()
    await page.getByRole('button', { name: '第 2 处冲突：选用 main（当前）' }).click()
    await left.getByText('全部冲突已选定').waitFor()
    await shot('conflict-settled')
    await result.getByRole('button', { name: '交换先后顺序' }).click()
    // Another file and back: the choices are still there.
    await change('gone.txt').locator('.ws-main').click()
    await page.getByText('一边修改了这个文件，另一边删除了它').waitFor()
    await shot('conflict-whole')
    await change('notes.md').locator('.ws-main').click()
    await left.getByText('全部冲突已选定').waitFor()
    // By hand: the first conflict gets a text of its own.
    await result.getByRole('button', { name: '手动编辑第 1 处冲突' }).click()
    await result.getByRole('textbox').fill('title by hand')
    await save.click()
    await until(() => !git('ls-files', '-u', 'notes.md'), 'notes.md 已暂存')
    assert.equal(get('notes.md'), doc('title by hand', 'summary from main\nsummary from topic'))

    // ---- a file one side deleted; the view moved on to it by itself -------------------------------------------------
    await page.locator('.cf-whole-actions').getByRole('button', { name: /删除文件/ }).click()
    const said = await confirm('这些冲突文件整个采用一方的版本？')
    assert.match(said, /main（当前）/)
    assert.match(said, /可以在“找回”中恢复/)
    await until(() => !git('ls-files', '-u'), '没有剩下的冲突')
    assert.equal(get('gone.txt'), undefined)
    // The notice gives the conflict back.
    await page.locator('.toast').getByRole('button', { name: '恢复' }).last().click()
    await until(() => git('ls-files', '-u', 'gone.txt'), '重新处于冲突')
    assert.equal(get('gone.txt'), 'gone but edited\n')
    await change('gone.txt').locator('.ws-main').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '整个文件使用：topic（并入）' }).click()
    await confirm('这些冲突文件整个采用一方的版本？')
    await page.getByRole('button', { name: '继续合并' }).click()
    await until(() => git('log', '-1', '--format=%P').includes(' '), '合并完成')

    // ---- discarded changes -----------------------------------------------------------------------------------------
    put('z.txt', 'worth keeping\n')
    await page.keyboard.press('F5')
    await change('z.txt').locator('.ws-main').click()
    await page.keyboard.press('Delete')
    await confirm('丢弃以下文件的未暂存修改？')
    await until(() => get('z.txt') === 'z\n', '已丢弃')
    await page.keyboard.press('Control+K')
    await page.getByRole('combobox').fill('找回丢弃')
    await page.keyboard.press('Enter')
    const panel = page.getByTestId('undo-log')
    const entry = panel.getByTestId('trash-entry').first()
    await entry.getByRole('button', { name: 'z.txt' }).click()
    await entry.getByText('+worth keeping').waitFor()
    await shot('recover-trash')
    await entry.getByRole('button', { name: '恢复', exact: true }).click()
    await until(() => get('z.txt') === 'worth keeping\n', '已恢复')
    git('restore', 'z.txt')

    // ---- a lost commit ----------------------------------------------------------------------------------------------
    const kept = git('rev-parse', 'HEAD')
    const lost = commit('about to vanish', { 'lost.txt': 'x\n' })
    git('reset', '-q', '--hard', kept)
    await page.keyboard.press('Escape')
    await page.keyboard.press('F5')
    await page.getByTestId('undo-log-button').click()
    await panel.getByRole('button', { name: '丢失的提交' }).click()
    const row = panel.locator(`[data-testid="lost-commit"][data-hash="${lost}"]`)
    await row.waitFor()
    await shot('recover-lost')
    await row.getByRole('button', { name: '新建分支' }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: '分支名称' })
    await dialog.getByRole('textbox').first().fill('rescued')
    await dialog.getByRole('button', { name: '创建并切换' }).click()
    await until(() => git('branch', '--list', 'rescued'), '新分支')
    assert.equal(git('rev-parse', 'rescued'), lost)
  },
)
