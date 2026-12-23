// End-to-end check of the repository overview, the small file tools (ignoring, stashing some files) and co-authors.
import assert from 'node:assert/strict'
import { until, withApp } from './app.mjs'

await withApp(
  'insights',
  ({ commit, git, put }) => {
    commit('first', { 'src/a.txt': 'a\n', 'src/b.txt': 'b\n', 'c.txt': 'c\n' })
    commit('change a', { 'src/a.txt': 'a2\n' })
    git('switch', '-qc', 'topic')
    commit('topic work', { 'src/b.txt': 'b2\n' })
    git('switch', '-q', 'main')
    put('src/a.txt', 'a3\n')
    put('c.txt', 'c3\n')
    put('logs/one.log', '1\n')
    put('two.log', '2\n')
  },
  async ({ page, git, get, put, shot }) => {
    const change = (file) => page.locator('.ws-change', { hasText: file })
    const menu = (name) => page.getByRole('menuitem', { name })
    const overview = page.getByTestId('insights')
    const commits = page.locator('.ws-commit')

    // ---- the overview, and where its entries lead -------------------------------------------------------------------
    await change('a.txt').first().waitFor()
    await page.keyboard.press('Control+3')
    await overview.getByText('main 近一年有 2 次提交').waitFor()
    await shot('insights')
    // The chart is one tab stop; the arrow keys move between days, and a day opens its last commit.
    const today = overview.locator('.in-days button').last()
    assert.equal(await overview.locator('.in-days button[tabindex="0"]').count(), 1)
    await today.focus()
    await page.keyboard.press('ArrowLeft')
    assert.equal(await page.evaluate(() => document.activeElement.dataset.at.split('-')[0]), '51')
    await page.keyboard.press('ArrowRight')
    await overview.locator('.in-days button[data-level]:not([data-level="0"])').last().click()
    await page.locator('.ws-detail').getByText('change a').first().waitFor()

    await page.keyboard.press('Control+3')
    await overview.getByRole('button', { name: /a\.txt/ }).click()
    await until(async () => (await commits.count()) === 2, '只列出改过 src/a.txt 的提交')
    await page.keyboard.press('Control+3')
    await overview.getByRole('button', { name: /^topic/ }).click()
    await until(async () => (await commits.count()) === 3, '列出 topic 分支的提交')

    // ---- ignoring -----------------------------------------------------------------------------------------------------
    await page.keyboard.press('Control+1')
    await change('two.log').first().click({ button: 'right' })
    await menu(/^忽略/).click()
    await menu(/所有 \*\.log 文件/).click()
    await until(async () => !(await change('.log').count()), '日志文件不再列出')
    assert.equal(get('.gitignore'), '*.log\n')

    // ---- stashing one file --------------------------------------------------------------------------------------------
    await change('c.txt').first().click({ button: 'right' })
    await menu(/只储藏这个文件/).click()
    const ask = page.getByRole('dialog', { name: /储藏所选文件/ })
    await ask.getByRole('textbox').first().fill('only c')
    await page.keyboard.press('Enter')
    await until(async () => !(await change('c.txt').count()), 'c.txt 已储藏')
    assert.equal(get('c.txt'), 'c\n')
    assert.equal(get('src/a.txt'), 'a3\n')
    assert.match(git('stash', 'list'), /only c/)

    // ---- a co-author from the history, and the clean tree after the commit --------------------------------------------
    git('commit', '-qam', 'by Ada', '--author', 'Ada <ada@example.invalid>')
    await page.keyboard.press('F5')
    await until(async () => !(await change('a.txt').count()), 'a.txt 已提交')
    await change('.gitignore').dblclick()
    await page.getByRole('textbox', { name: '提交摘要' }).fill('with help')
    const add = page.getByRole('button', { name: '添加协作者' })
    await add.click()
    const ada = menu('Ada <ada@example.invalid>')
    await ada.waitFor()
    // At the bottom of the window the menu opens upwards instead of covering its button.
    const [top, list] = [await add.boundingBox(), await page.getByRole('menu').boundingBox()]
    assert.ok(list.y + list.height <= top.y, '菜单在按钮上方')
    await ada.click()
    await add.click()
    await menu(/^其他人/).click()
    const other = page.getByRole('dialog', { name: '添加协作者' })
    await other.getByLabel('姓名').fill('Bo')
    await other.getByLabel('邮箱').fill('bo@example.invalid')
    await page.keyboard.press('Enter')
    await other.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '提交 1 个文件' }).click()
    await page.getByText('工作区干净').first().waitFor()
    await page.locator('.ws-last', { hasText: 'with help' }).waitFor()
    assert.equal(
      git('log', '-1', '--format=%B').trim(),
      'with help\n\nCo-authored-by: Ada <ada@example.invalid>\nCo-authored-by: Bo <bo@example.invalid>',
    )
    await shot('clean')

    // ---- a filter goes away with its field ----------------------------------------------------------------------------
    for (let i = 0; i < 8; i++) put(`many/${i}.txt`, 'x\n')
    await page.keyboard.press('F5')
    await page.getByRole('searchbox', { name: '筛选改动文件' }).fill('nothing like it')
    await page.getByText('没有匹配的文件').waitFor()
    git('add', '-A')
    git('commit', '-qm', 'many')
    put('late.txt', 'x\n')
    await page.keyboard.press('F5')
    await change('late.txt').waitFor()
    assert.equal(await page.getByText('没有匹配的文件').count(), 0)
  },
)
