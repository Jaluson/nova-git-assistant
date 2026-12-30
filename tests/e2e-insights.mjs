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
    await page.getByRole('textbox', { name: '提交信息', exact: true }).fill('with help')
    const add = page.getByRole('button', { name: '更多提交选项' })
    const authors = async () => {
      await add.click()
      await menu('添加协作者…').click()
    }
    await authors()
    const ada = menu('Ada <ada@example.invalid>')
    await ada.waitFor()
    // At the bottom of the window the menu grows upwards out of its button, whose double stays where the button is.
    await page.locator('.popup[data-morphing]').waitFor({ state: 'detached' })
    const [at, face, list] = [await add.boundingBox(), await page.locator('.popup .grow-face').boundingBox(), await page.getByRole('menu').boundingBox()]
    assert.ok(Math.abs(face.x - at.x) < 1 && Math.abs(face.y - at.y) < 1, '菜单里的按钮在原位')
    assert.ok(list.y < at.y && list.y + list.height <= at.y + at.height + 8, '菜单向上展开')
    // The name beside that double is a caption: pressing it leaves the menu open, and only the double puts it away.
    await page.locator('.popup .grow-title').click()
    assert.equal(await page.locator('.popup[data-leaving]').count(), 0, '点菜单标题不收起菜单')
    assert.equal(await ada.count(), 1, '点菜单标题不收起菜单')
    await page.locator('.popup .grow-face').click()
    await page.getByRole('menu').waitFor({ state: 'detached' })
    await authors()
    await ada.click()
    await until(async () => (await page.getByRole('textbox', { name: '提交信息', exact: true }).inputValue()).includes('Co-authored-by: Ada'), '协作者已写入')
    await authors()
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

    // ---- The list, the preview and both directions of keyboard navigation follow the same filter. --------------------
    for (let i = 0; i < 8; i++) put(`many/${i}${i === 1 || i === 3 ? '-review' : ''}.txt`, 'x\n')
    git('add', 'many/6.txt')
    await page.keyboard.press('F5')
    const filter = page.getByRole('searchbox', { name: '筛选改动文件' })
    const current = page.locator('.ws-change[data-current="true"]:not([data-ghost])')
    const preview = async (name) => {
      await current.getByText(name, { exact: true }).waitFor()
      await page.locator('.ws-sheet .ws-bar').getByText(name, { exact: true }).waitFor()
    }
    await change('0.txt').first().click()
    await filter.fill('REVIEW')
    await preview('1-review.txt')
    assert.equal(await page.locator('.ws-group').count(), 1)
    const hiddenFileHint = page.getByRole('button', { name: '包含筛选外的 1 个文件' })
    await hiddenFileHint.waitFor()
    await current.locator('.ws-main').focus()
    await page.keyboard.press(']')
    await preview('3-review.txt')
    await page.keyboard.press(']')
    await preview('1-review.txt')
    await page.keyboard.press('[')
    await preview('3-review.txt')

    const noResults = page.locator('.ws-sheet').getByText('没有匹配的文件')
    await filter.fill('nothing like it')
    await noResults.waitFor()
    assert.equal(await page.locator('.ws-group, .ws-sheet .ws-diff').count(), 0)
    await page.keyboard.press('Control+Shift+A')
    await page.locator('.ws-sheet').getByRole('button', { name: '清空搜索' }).click()
    assert.equal(await filter.inputValue(), '')
    await preview('0.txt')

    // Staging the matches leaves the other files alone, including one staged before the search.
    await filter.fill('review')
    await page.keyboard.press('Control+Shift+A')
    await page.getByRole('button', { name: '全部取消暂存', exact: true }).waitFor()
    assert.deepEqual(git('diff', '--cached', '--name-only').split(/\r?\n/), ['many/1-review.txt', 'many/3-review.txt', 'many/6.txt'])
    await page.getByRole('button', { name: '全部取消暂存', exact: true }).click()
    await page.getByRole('button', { name: '全部暂存', exact: true }).waitFor()
    assert.equal(git('diff', '--cached', '--name-only'), 'many/6.txt')
    await hiddenFileHint.click()
    assert.equal(await filter.inputValue(), '')
    assert.equal(await hiddenFileHint.count(), 0)

    // A filter goes away with its field.
    await filter.fill('nothing like it')
    await noResults.waitFor()
    git('add', '-A')
    git('commit', '-qm', 'many')
    put('late.txt', 'x\n')
    await page.keyboard.press('F5')
    await change('late.txt').waitFor()
    assert.equal(await page.getByText('没有匹配的文件').count(), 0)
  },
)
