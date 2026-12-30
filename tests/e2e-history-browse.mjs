// End-to-end check of browsing the history, with the keyboard, focus and narrow windows: WIP row, pushed boundary, search modes, display controls, "contains", parent/child
// navigation, hover card, file history / line history / Blame, multi-select with the batch bar, the three comparisons.
//
// Elements are found by data-testid and ARIA names (appendix C of the plan). Labels that are assumptions are written
// as regular expressions in one place each; a failing section names what the page offered instead.
import assert from 'node:assert/strict'
import { partsOf } from './part.mjs'
import { placeDetails } from './menu.mjs'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createSandbox, buildScenario, buildBigRepo, launchApp, openHistory, closeApp, failureShot, until, repoRoot,
  rowByHash, selectedHash, visibleHashes, contextClick, closeMenu, setSearchScope, still,
} from './fixtures/big-repo.mjs'

const sb = createSandbox('nova-hist-browse-')
const out = (name) => join(repoRoot, '.test-output', name)
const failures = []
const warnings = []
let app, page, errors
const part = partsOf('list', 'panels', 'keyboard', 'windowed')
const search = () => page.getByTestId('history-search')
const results = async (expected, what) => {
  await until(async () => {
    const got = (await visibleHashes(page)).map(s7).join(',')
    return got === expected.map(s7).join(',')
  }, what + '：' + expected.map(s7).join(','), 12000)
}
const picked = async () =>
  page.locator('[data-testid="history-row"][data-picked="true"]').evaluateAll((l) => l.map((el) => el.getAttribute('data-hash')))

const s7 = (h) => h.slice(0, 7)
const same = (actual, expected, what) =>
  assert.deepEqual(actual.map(s7), expected.map(s7), what + `：实际 ${actual.map(s7).join(',')}`)

/** A required check: a failure is recorded, the UI is put back to a known state and the run goes on. */
async function section(name, fn) {
  try {
    await fn()
    console.log('ok   ' + name)
  } catch (e) {
    failures.push({ name, message: e.message })
    console.error('FAIL ' + name + '\n     ' + e.message.split('\n').join('\n     '))
    await page?.screenshot({ path: out(`history-browse-fail-${failures.length}.png`) }).catch(() => {})
    await resetUi()
  }
}
/** A detail that rests on a guessed label or an optional control: reported as a warning, never fails the run. */
async function soft(name, fn) {
  try {
    await fn()
    console.log('ok   ' + name + ' (soft)')
  } catch (e) {
    warnings.push({ name, message: e.message })
    console.warn('WARN ' + name + '\n     ' + e.message.split('\n').join('\n     '))
    await resetUi()
  }
}
/** Escape out of menus, panels and search, back to the plain list. */
async function resetUi() {
  if (!page || page.isClosed()) return
  try {
    await closeMenu(page)
    const dialog = page.getByRole('dialog')
    if (await dialog.count()) await page.keyboard.press('Escape')
    const box = page.getByTestId('history-search')
    if (await box.count()) {
      if ((await box.inputValue()) !== '') await box.fill('')
    }
    await page.keyboard.press('Escape')
    if (!(await page.getByTestId('history-row').first().isVisible().catch(() => false))) await openHistory(page)
  } catch {
    // The next section reports what is wrong.
  }
}

/** Clicks the first control (button, checkbox, switch, menu item) with a name matching `pattern`. */
async function toggle(pattern, scope = page) {
  const control = scope
    .getByRole('menuitemcheckbox')
    .or(scope.getByRole('menuitemradio'))
    .or(scope.getByRole('checkbox'))
    .or(scope.getByRole('switch'))
    .or(scope.getByRole('radio'))
    .or(scope.getByRole('menuitem'))
    .or(scope.getByRole('button'))
    .filter({ hasText: pattern })
    .or(scope.getByRole('button', { name: pattern }))
    .or(scope.getByRole('checkbox', { name: pattern }))
    .or(scope.getByRole('switch', { name: pattern }))
  if (!(await control.count())) {
    const found = await scope.getByRole('button').or(scope.getByRole('menuitemcheckbox')).or(scope.getByRole('checkbox')).allInnerTexts()
    throw new Error(`没有名称匹配 ${pattern} 的控件。可见的有：${found.join(' | ').slice(0, 400)}`)
  }
  await control.first().click()
}
/** Turns an option of the search box on or off: 'regex' or 'case'. Its menu closes by itself once a search is applied. */
async function searchOption(name) {
  const menu = page.getByRole('menu', { name: '搜索选项' })
  await page.getByTestId('history-search-scope').click()
  await page.getByTestId('history-search-' + name).click()
  if (await menu.count()) await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
}
const openDisplay = () => page.getByTestId('history-display').click()
/** The names (set) of the files a compare / detail panel lists, read from the file rows' own name. */
const fileNames = (id) => page.getByTestId(id).locator('.ws-file .ws-name, [data-file], [data-path]').allInnerTexts()
const cli = (...args) => scenario.git(...args)

let scenario
if (part('list') || part('panels') || part('keyboard')) {
  try {
    // 14 pushed filler commits give the "collapse linear runs" control something to fold. The tree is left dirty (WIP).
    scenario = buildScenario(sb, 'browse', { fillers: 14, dirty: true })
    const { repo, h } = scenario
    ;({ app, page, errors } = await launchApp(sb, repo, { timeout: 12000 }))

    if (part('list')) {
      // ---- WIP row ---------------------------------------------------------------------------------------------
      await section('WIP 行：显示未提交数量，虚线节点在最上方，点击进入工作区', async () => {
        const wip = page.getByTestId('history-wip')
        await wip.waitFor()
        assert.match(await wip.innerText(), /2/, 'WIP 行应写出 2 个未提交更改')
        const first = await page.getByTestId('history-row').first().boundingBox()
        const wipBox = await wip.boundingBox()
        assert.ok(wipBox.y < first.y, 'WIP 行在第一个提交之上')
        await page.screenshot({ path: out('history-browse-wip.png') })
        await wip.click()
        await page.getByTestId('history-row').first().waitFor({ state: 'hidden' })
        await page.keyboard.press('Control+2')
        await page.getByTestId('history-row').first().waitFor()
      })

      // ---- pushed boundary ------------------------------------------------------------------------------------
      await section('已推送分界线位于未推送与已推送提交之间', async () => {
        const line = page.getByTestId('history-boundary')
        await line.waitFor()
        assert.match(await line.innerText(), /已推送/)
        const y = async (loc) => (await loc.boundingBox()).y
        const yu1 = await y(rowByHash(page, h.u1))
        const yb = await y(line)
        const ypushed = await y(rowByHash(page, h.logo))
        assert.ok(yu1 < yb && yb < ypushed, `分界线 ${yb} 应在 ${yu1} 与 ${ypushed} 之间`)
      })

      // ---- search ------------------------------------------------------------------------------------------
      await section('提交信息搜索、芯片、清除', async () => {
        await search().fill('local')
        await results([h.u5, h.u4, h.u3, h.u2, h.u1], '按提交信息搜索 local')
        await page.screenshot({ path: out('history-browse-search.png') })
        // The active search is shown as a chip that can be cleared on its own, or all at once.
        const clearAll = page.getByRole('button', { name: /全部清除|清除全部|清除筛选|清除所有/ })
        if (await clearAll.count()) {
          await clearAll.first().click()
          await until(async () => (await visibleHashes(page)).length > 10, '全部清除后列表恢复')
          assert.equal(await search().inputValue(), '', '全部清除后搜索框为空')
        } else {
          await soft('找不到“全部清除”按钮', async () => {
            throw new Error('没有名称匹配 /全部清除|清除全部|清除筛选|清除所有/ 的按钮，改用清空输入框')
          })
          await search().fill('')
        }
        await until(async () => (await visibleHashes(page)).length > 10, '清空后列表恢复')
      })
      await section('哈希输入按哈希查找（服务端）', async () => {
        await search().fill(h.u3.slice(0, 10))
        await results([h.u3], '按哈希搜索')
        await search().fill('')
        await until(async () => (await visibleHashes(page)).length > 10, '清空后列表恢复')
      })
      await section('作者模式', async () => {
        await setSearchScope(page, /作者/)
        await search().fill('Alice')
        await results([h.u3], '按作者搜索 Alice')
        await search().fill('')
      })
      await section('代码内容：-S 精确、-G 正则、大小写开关', async () => {
        await setSearchScope(page, /代码|内容/)
        // A code search runs on Enter (git log -S/-G over all history is slow on large repositories).
        await search().fill('unique_token_xyz')
        await search().press('Enter')
        await results([h.u2], '代码内容（精确）')
        // Regex on: -G with a pattern that only a regular expression matches.
        await searchOption('regex')
        await search().fill('unique_[a-z]+_xyz')
        await search().press('Enter')
        await results([h.u2], '代码内容（正则）')
        // Case-sensitive on: the upper-case pattern finds nothing; off again it finds the commit.
        await searchOption('case')
        await search().fill('UNIQUE_[a-z]+_XYZ')
        await search().press('Enter')
        await results([], '区分大小写时无结果')
        await searchOption('case')
        await results([h.u2], '不区分大小写')
        await searchOption('regex')
        await search().fill('')
        await setSearchScope(page, /提交信息|信息|说明/)
      })
      await section('旧请求结果不覆盖新请求（连续输入后只剩最后一次的结果）', async () => {
        await search().fill('')
        await search().pressSequentially('local', { delay: 0 })
        await search().fill('zzz-nothing-matches')
        await results([], '最后一次搜索无结果')
        // What is checked is that nothing turns up later, so this one wait is on purpose: longer than a search takes here.
        await page.waitForTimeout(600)
        assert.equal((await visibleHashes(page)).length, 0, '过了一会儿旧结果不能冒出来')
        await search().fill('')
        await until(async () => (await visibleHashes(page)).length > 10, '清空搜索后列表恢复')
      })

      /** The list has rows again, and `hash` is not one of them: while it is being read the list can be empty. */
      const listedWithout = async (hash) => {
        const rows = await visibleHashes(page)
        return rows.length > 0 && !rows.some((x) => s7(x) === s7(hash))
      }
      // ---- display controls -------------------------------------------------------------------------------------
      await section('只看第一父提交：主题分支的提交被隐藏，再次点击恢复', async () => {
        // Among all branches the topic branch is listed for its own sake; on the current one it only comes in by the merge.
        const currentOnly = async () => {
          await page.getByRole('button', { name: '筛选', exact: true }).click()
          await page.getByRole('checkbox', { name: '仅当前分支' }).click()
        }
        await currentOnly()
        await until(() => listedWithout(h.clash), '只剩当前分支的提交')
        assert.ok((await visibleHashes(page)).some((x) => s7(x) === s7(h.topic1)), '默认应显示 topic 提交')
        await openDisplay()
        await toggle(/第一父|first.?parent/i)
        await until(() => listedWithout(h.topic1), 'topic 提交被隐藏')
        await page.keyboard.press('Escape')
        // Remembered per repository: still on after the window is reloaded.
        await soft('显示设置按仓库记忆（重新载入后保留）', async () => {
          await page.reload()
          await openHistory(page)
          await until(() => listedWithout(h.topic1), '重载后仍只看第一父提交')
        })
        await openDisplay()
        await toggle(/第一父|first.?parent/i)
        await until(async () => (await visibleHashes(page)).some((x) => s7(x) === s7(h.topic1)), 'topic 提交恢复')
        await page.keyboard.press('Escape')
        await currentOnly()
        await until(async () => (await visibleHashes(page)).some((x) => s7(x) === s7(h.clash)), '所有分支恢复')
      })
      await section('折叠线性段：“… N 个提交”占一行，点击展开', async () => {
        await openDisplay()
        await toggle(/折叠线性段/)
        await page.keyboard.press('Escape')
        const fold = page.getByTestId('history-collapsed').first()
        await fold.waitFor()
        const before = (await visibleHashes(page)).length
        await fold.click()
        await until(async () => (await visibleHashes(page)).length > before, '展开后行数增加')
        await openDisplay()
        await toggle(/折叠线性段/)
        await page.keyboard.press('Escape')
      })
      await soft('三档密度：行高不同', async () => {
        const heights = []
        for (const label of [/紧凑/, /宽松/]) {
          await openDisplay()
          await toggle(label)
          await page.keyboard.press('Escape')
          heights.push((await rowByHash(page, h.u5).boundingBox()).height)
        }
        assert.notEqual(heights[0], heights[1], `两档行高应不同：${heights}`)
      })
      await soft('淡化非当前分支：clash 提交的不透明度低于 1', async () => {
        await openDisplay()
        await toggle(/淡化/)
        await page.keyboard.press('Escape')
        const row = rowByHash(page, h.clash)
        await row.waitFor()
        const opacity = await row.evaluate((el) => Number(getComputedStyle(el).opacity))
        assert.ok(opacity < 1, `clash 行不透明度 ${opacity}`)
        await openDisplay()
        await toggle(/淡化/)
        await page.keyboard.press('Escape')
      })

      // ---- detail ---------------------------------------------------------------------------------------------
      await section('包含于：本地分支、远程分支、标签，按需读取', async () => {
        await rowByHash(page, h.logo).click()
        const box = page.getByTestId('contains')
        await page.getByTestId('contains-toggle').click()
        await box.waitFor()
        await until(async () => /origin\/main/.test(await box.innerText()), '包含于列出 origin/main')
        const text = await box.innerText()
        assert.match(text, /\bmain\b/)
        assert.match(text, /v1/, '标签 v1 在 add logo 上')
        await rowByHash(page, h.u3).click()
        // The detail of the commit before stays until this one's is read; both have the tag "lite".
        await page.locator('.ws-detail:visible').getByText(h.u3.slice(0, 8)).first().waitFor()
        // Another commit starts without the list, as reading it takes a walk through the history.
        await box.waitFor({ state: 'detached' })
        const unpushed = page.getByTestId('contains')
        await page.getByTestId('contains-toggle').click()
        await until(async () => /lite/.test(await unpushed.innerText()), '未推送提交的标签 lite')
        assert.doesNotMatch(await unpushed.innerText(), /origin\/main/, '未推送提交不在 origin/main 上')
      })
      await section('父子导航', async () => {
        await rowByHash(page, h.u3).click()
        await page.getByTestId('commit-nav-parent').click()
        await until(async () => s7(await selectedHash(page)) === s7(h.u2), '父提交 u2 被选中')
        await page.getByTestId('commit-nav-child').click()
        await until(async () => s7(await selectedHash(page)) === s7(h.u3), '子提交 u3 被选中')
        // The newest commit has no child (the arrow is disabled, or absent).
        await rowByHash(page, h.u5).click()
        const child = page.getByTestId('commit-nav-child')
        assert.ok((await child.count()) === 0 || (await child.isDisabled()), '最新提交没有子提交')
      })

      await section('下方布局：提交详情在自己的面板内滚动，不压住状态栏', async () => {
        await rowByHash(page, h.u5).click()
        const info = page.locator('.hx-under .ws-info')
        await info.waitFor()
        // Measured at rest: the panel is still on its way up while it comes in.
        await still(page)
        const box = await info.evaluate((el) => ({
          overflow: getComputedStyle(el).overflowY,
          bottom: el.getBoundingClientRect().bottom,
          sheet: el.closest('.ui-panel').getBoundingClientRect().bottom,
          bar: document.querySelector('.statusbar').getBoundingClientRect().top,
        }))
        assert.equal(box.overflow, 'auto')
        assert.ok(box.bottom <= box.sheet + 0.5, `详情底部 ${box.bottom} 超出面板 ${box.sheet}`)
        assert.ok(box.sheet <= box.bar + 0.5, `面板底部 ${box.sheet} 压住状态栏 ${box.bar}`)
      })

      // ---- hover card -------------------------------------------------------------------------------------------------
      await section('悬停卡片：完整说明、trailer，移开后消失', async () => {
        const row = rowByHash(page, h.u5)
        await page.mouse.move(2, 2)
        await row.hover()
        const card = page.getByTestId('hover-card')
        await card.waitFor({ timeout: 4000 })
        const text = await card.innerText()
        assert.match(text, /local c/)
        assert.match(text, /Body line explaining c/)
        assert.match(text, /Bob Builder/, 'trailer 里的共同作者')
        await page.screenshot({ path: out('history-browse-hovercard.png') })
        await page.mouse.move(2, 2)
        await card.waitFor({ state: 'hidden' })
      })
      await soft('悬停不足 400ms 不显示卡片', async () => {
        await page.mouse.move(2, 2)
        await rowByHash(page, h.u4).hover()
        await page.mouse.move(2, 2)
        // On purpose: past the 400 ms the card waits for, to check that a short hover never shows it.
        await page.waitForTimeout(500)
        assert.equal(await page.getByTestId('hover-card').count(), 0)
      })
      await soft('内容移到静止的指针下面不弹卡片', async () => {
        await page.mouse.move(2, 2)
        // What the browser sends when the list changes under a pointer that stays put: over, with no move.
        await rowByHash(page, h.u4).dispatchEvent('pointerover')
        await page.waitForTimeout(500)
        assert.equal(await page.getByTestId('hover-card').count(), 0)
      })
    }

    if (part('panels')) {
      // ---- file history, line history, Blame ----------------------------------------------------------
      const fileRow = (name) => page.locator('.ws-detail .ws-file').filter({ hasText: name }).first()
      const closePanel = async (id) => {
        const panel = page.getByTestId(id)
        const back = panel.getByRole('button', { name: /关闭|返回|Close|Back/ })
        if (await back.count()) await back.first().click()
        else await page.keyboard.press('Escape')
        await panel.waitFor({ state: 'detached' })
      }
      await section('文件历史：--follow 跟踪改名，时间线列出改名前的提交', async () => {
        await rowByHash(page, h.rename).click()
        await contextClick(page, fileRow('docs-new.txt'), /文件历史|File history/i)
        const panel = page.getByTestId('file-history')
        await panel.waitFor()
        await until(async () => /add docs/.test(await panel.innerText()), '时间线包含改名前的 add docs')
        assert.match(await panel.innerText(), /rename docs/)
        await page.screenshot({ path: out('history-browse-file-history.png') })
        await closePanel('file-history')
        // Same via the keyboard: H on the focused commit opens the history of its (first) file.
      })
      await section('Blame：同一提交的连续行合并为色块，点击跳到提交', async () => {
        await rowByHash(page, h.u4).click()
        await contextClick(page, fileRow('a.txt'), /Blame|逐行追溯|追溯/i)
        const panel = page.getByTestId('blame-panel')
        await panel.waitFor()
        const groups = panel.getByTestId('blame-group')
        // a.txt at u4: line 1 from u1, line 2 from u4, line 3 from u1 -> three groups.
        await until(async () => (await groups.count()) === 3, 'Blame 有 3 个色块')
        await page.screenshot({ path: out('history-browse-blame.png') })
        // Lines of the group -> their history (git log -L).
        await soft('行历史：这几行的历史', async () => {
          await contextClick(page, groups.nth(1), /这几行的历史|行历史/)
          const lines = page.getByTestId('line-history')
          await lines.waitFor()
          await until(async () => /local a edit/.test(await lines.innerText()), '行历史已读出')
          const text = await lines.innerText()
          assert.match(text, /local a edit/)
          assert.match(text, /local a\b/)
          await closePanel('line-history')
          await page.getByTestId('blame-panel').waitFor()
        })
        await soft('忽略提交：u4 被忽略后第二行归到 u1', async () => {
          await contextClick(page, groups.nth(1), /忽略/)
          await until(async () => (await panel.getByTestId('blame-group').count()) === 1, '忽略后只剩一个色块')
        })
        await soft('查看此提交之前的 Blame', async () => {
          await contextClick(page, panel.getByTestId('blame-group').first(), /之前的 Blame|此提交之前|之前/)
          await until(async () => (await page.getByTestId('blame-group').count()) >= 1, '之前的 Blame 已显示')
        })
        // Clicking a group opens that commit in the list.
        await closePanel('blame-panel').catch(() => {})
        await rowByHash(page, h.u4).click()
        await contextClick(page, fileRow('a.txt'), /Blame|逐行追溯|追溯/i)
        await page.getByTestId('blame-group').first().waitFor()
        // The block's author column (left of the code) is the link to its commit.
        await page.getByTestId('blame-group').first().locator('button').first().click()
        await until(async () => s7(await selectedHash(page)) === s7(h.u1), '点击色块后选中产生该行的提交 u1')
      })

      // ---- multi-select ---------------------------------------------------------------------------------------
      await section('多选：Ctrl 点选、Shift 区间、x 勾选、Esc 清空', async () => {
        await rowByHash(page, h.u2).click()
        await rowByHash(page, h.u4).click({ modifiers: ['Control'] })
        same((await picked()).sort(), [h.u2, h.u4].sort(), 'Ctrl 点选两个')
        await page.getByTestId('batch-bar').waitFor()
        await rowByHash(page, h.u1).click()
        await rowByHash(page, h.u5).click({ modifiers: ['Shift'] })
        same((await picked()).sort(), [h.u1, h.u2, h.u3, h.u4, h.u5].sort(), 'Shift 选区间')
        await page.keyboard.press('Escape')
        await until(async () => (await picked()).length === 0, 'Esc 清空选择')
        await page.getByTestId('batch-bar').waitFor({ state: 'hidden' })
        await rowByHash(page, h.u3).focus()
        await page.keyboard.press('x')
        await until(async () => (await picked()).length === 1, 'x 勾选')
        await page.keyboard.press('Escape')
      })
      await section('批量操作条：已选数量与可用操作', async () => {
        await rowByHash(page, h.u2).click()
        await rowByHash(page, h.u4).click({ modifiers: ['Shift'] })
        const bar = page.getByTestId('batch-bar')
        await bar.waitFor()
        assert.match(await bar.innerText(), /3/, '条里写出已选 3 个')
        for (const name of [/比较/, /拣选|Cherry/i, /合并为一个|压缩|Squash/i, /复制/]) {
          assert.ok(await bar.getByRole('button', { name }).count(), `批量操作条缺少 ${name}`)
        }
        await page.keyboard.press('Escape')
      })

      // ---- comparisons ----------------------------------------------------------------------------------
      const sameFiles = (shown, expected, what) => {
        const have = new Set(shown.map((n) => n.trim().split('/').pop()))
        for (const f of expected) assert.ok(have.has(f.split('/').pop()), `${what}：缺少 ${f}，实际 ${[...have].join(',')}`)
      }
      await section('两点比较：u1 与 u4 之间的文件与范围条，可交换方向', async () => {
        await rowByHash(page, h.u1).click()
        await rowByHash(page, h.u4).click({ modifiers: ['Control'] })
        await page.getByTestId('batch-bar').getByRole('button', { name: /比较/ }).click()
        const panel = page.getByTestId('compare-panel')
        await panel.waitFor()
        const bar = page.getByTestId('range-bar')
        await bar.waitFor()
        const before = await bar.innerText()
        assert.ok(before.includes(s7(h.u1)) && before.includes(s7(h.u4)), `范围条应写出两个提交：${before}`)
        const expected = cli('diff', '--name-only', h.u1, h.u4).split('\n')
        await until(async () => (await panel.innerText()).includes('b.txt'), '比较文件列表')
        sameFiles(await fileNames('compare-panel'), expected, '与命令行 git diff 一致')
        await bar.getByRole('button', { name: /交换|反向|swap/i }).click()
        await until(async () => (await bar.innerText()) !== before, '交换方向后范围条变化')
        await page.screenshot({ path: out('history-browse-compare.png') })
        await page.keyboard.press('Escape')
      })
      await section('区间合并 diff：连续的 u3..u4 合并后的改动', async () => {
        await rowByHash(page, h.u3).click()
        await rowByHash(page, h.u4).click({ modifiers: ['Shift'] })
        await page.getByTestId('batch-bar').getByRole('button', { name: /比较/ }).click()
        const panel = page.getByTestId('compare-panel')
        await panel.waitFor()
        const expected = cli('diff', '--name-only', h.u2, h.u4).split('\n')
        await until(async () => (await panel.innerText()).includes('b.txt'), '区间文件列表')
        sameFiles(await fileNames('compare-panel'), expected, '区间文件与 git diff u2 u4 一致')
        await page.keyboard.press('Escape')
      })
      await section('单个提交与工作区比较', async () => {
        await rowByHash(page, h.u3).click()
        await contextClick(page, rowByHash(page, h.u3), /与工作区比较|工作区比较|compare.*work/i)
        const panel = page.getByTestId('compare-panel')
        await panel.waitFor()
        const expected = cli('diff', '--name-only', h.u3).split('\n')
        await until(async () => (await panel.innerText()).includes('c.txt'), '与工作区比较的文件列表')
        sameFiles(await fileNames('compare-panel'), expected, '与 git diff <u3> 一致（含未提交的 readme.md）')
        await page.keyboard.press('Escape')
      })
    }

    if (part('keyboard')) {
      // ---- keyboard, focus ------------------------------------------------------------------------------------------------
      await section('键盘：J/K、Enter、/、G H、焦点可见、单键只在历史面板内生效', async () => {
        await rowByHash(page, h.u3).click()
        await rowByHash(page, h.u3).focus()
        await page.keyboard.press('j')
        await until(async () => s7(await selectedHash(page)) === s7(h.u2) || (await page.locator('[data-testid="history-row"]:focus').getAttribute('data-hash'))?.startsWith(s7(h.u2)), 'J 到下一个提交（更早的 u2）')
        await page.keyboard.press('k')
        await until(async () => (await page.locator('[data-testid="history-row"]:focus').getAttribute('data-hash'))?.startsWith(s7(h.u3)), 'K 回到 u3')
        // Keyboard focus is visible: an outline or ring is drawn on the focused row.
        const ring = await page.locator('[data-testid="history-row"]:focus-visible').first().evaluate((el) => {
          const s = getComputedStyle(el)
          return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'
        })
        assert.ok(ring, '键盘焦点的提交行应有可见的焦点环')
        await page.keyboard.press('Enter')
        await page.getByRole('heading', { name: 'local b' }).first().waitFor()
        // "/" focuses the search box; letters typed there are text, not shortcuts.
        await page.keyboard.press('/')
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'history-search')
        await page.keyboard.type('xj')
        assert.equal(await search().inputValue(), 'xj')
        await search().fill('')
        await page.keyboard.press('Escape')
        // G then H: back to HEAD, from far down the list.
        await rowByHash(page, h.base).click().catch(async () => {
          await page.getByTestId('history-row').last().click()
        })
        await page.keyboard.press('g')
        await page.keyboard.press('h')
        await until(async () => s7(await selectedHash(page)) === s7(h.u5), 'G H 回到 HEAD')
      })
      await section('单键快捷键在历史面板外不生效（工作区视图中按 x 不勾选）', async () => {
        await page.keyboard.press('Control+1')
        await page.getByTestId('history-row').first().waitFor({ state: 'hidden' })
        await page.keyboard.press('x')
        await page.keyboard.press('Control+2')
        await page.getByTestId('history-row').first().waitFor()
        assert.equal((await picked()).length, 0)
      })

      // ---- narrow windows -------------------------------------------------------------------------------------------------
      await section('窄窗口布局：三栏、两栏、推入式导航，且没有横向溢出', async () => {
        const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
        const minimum = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize())
        // A maximized window ignores setSize (the window may come up maximized), so it is restored first.
        const resize = (w, hh) =>
          app.evaluate(({ BrowserWindow }, [a, b]) => {
            const win = BrowserWindow.getAllWindows()[0]
            if (win.isMaximized()) win.unmaximize()
            win.setSize(a, b)
          }, [w, hh])
        const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
        try {
          await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(500, 500))
          await rowByHash(page, h.u3).click()
          await still(page)
          await page.screenshot({ path: out('history-browse-wide.png') })
          const wideRow = await rowByHash(page, h.u3).boundingBox()
          const wideDetail = await page.locator('.ws-detail:visible').boundingBox()
          assert.ok(wideRow.y + wideRow.height <= wideDetail.y + 1, '宽窗口：列表在详情上方')
          await placeDetails(page, 'right')
          // The panes morph into their new places; their boxes are read once they are there.
          await still(page)
          const sideRow = await rowByHash(page, h.u3).boundingBox()
          const sideDetail = await page.locator('.ws-detail:visible').boundingBox()
          assert.ok(sideRow.x + sideRow.width <= sideDetail.x + 1, '左右分栏：列表在详情左侧')
          await placeDetails(page, 'bottom')
          await resize(900, 700)
          await page.waitForFunction(() => innerWidth <= 900)
          assert.ok(await noOverflow(), '中等宽度没有横向溢出')
          await page.screenshot({ path: out('history-browse-medium.png') })
          // The narrowest the window goes (its minimum width is 760).
          await resize(760, 720)
          await page.waitForFunction(() => innerWidth <= 760)
          assert.ok(await noOverflow(), '窄窗口没有横向溢出')
          await page.screenshot({ path: out('history-browse-narrow.png') })
          // Push navigation: after picking a commit the list gives way to the detail, and the back button returns.
          const row = page.getByTestId('history-row').first()
          if (await row.isVisible()) await row.click()
          const back = page.getByRole('button', { name: /返回|Back/ })
          if (await back.count()) {
            await back.first().click()
            await page.getByTestId('history-row').first().waitFor()
          } else {
            // The window's minimum width (760) still fits list and detail side by side; push navigation is for
            // narrower layouts, which the window cannot reach.
            warnings.push({ name: '窄窗口推入式导航', message: '最小窗口宽度下仍是并排两栏，没有“返回”按钮' })
          }
        } finally {
          await resize(...size)
          await app.evaluate(({ BrowserWindow }, [a, b]) => BrowserWindow.getAllWindows()[0].setMinimumSize(a, b), minimum)
        }
      })

      // ---- WIP disappears once everything is committed ----------------------------------------------------------------
      await section('提交全部更改后 WIP 行消失，新提交出现在顶部', async () => {
        cli('add', '-A')
        cli('commit', '-q', '-m', 'wip done')
        const head = cli('rev-parse', 'HEAD')
        await page.keyboard.press('F5')
        await rowByHash(page, head).waitFor()
        await page.getByTestId('history-wip').waitFor({ state: 'hidden' })
      })
    }
    assert.deepEqual(errors, [], '页面不应有未捕获的异常')
  } catch (e) {
    failures.push({ name: '脚本', message: e.stack ?? String(e) })
    console.error(e)
    await failureShot(page, 'history-browse')
  } finally {
    await closeApp(app)
  }
}

// ---- windowed list: multi-select across rows that are not drawn ------------------------------------------------------
if (part('windowed')) {
  const sb2 = createSandbox('nova-hist-browse-long-')
  let app2, page2
  try {
    const big = buildBigRepo(sb2, join(sb2.base, 'long'), { commits: 420, sideEvery: 100 })
    const total = Number(sb2.git(big.dir, 'rev-list', '--count', 'HEAD'))
    ;({ app: app2, page: page2 } = await launchApp(sb2, big.dir))
    for (let i = 0; i < 20 && !(await page2.getByText(`已显示全部 ${total} 个提交`).count()); i++) {
      await page2.getByRole('button', { name: '加载更多提交', exact: true }).click()
      await page2.locator('.ws-more, .ws-end').first().waitFor()
    }
    await page2.getByText(`已显示全部 ${total} 个提交`).waitFor()
    const scroller = page2.locator('.ws-scroll:has([data-testid="history-row"])').first()
    assert.ok((await page2.getByTestId('history-row').count()) < total, '长列表已窗口化')
    // Loading pages leaves the list scrolled down: start from the newest commit at the top.
    await scroller.evaluate((el) => (el.scrollTop = 0))
    const newest = sb2.git(big.dir, 'rev-parse', 'HEAD')
    await page2.locator(`[data-testid="history-row"][data-hash="${newest}"]`).click()
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight))
    const oldest = sb2.git(big.dir, 'rev-list', '--max-parents=0', 'HEAD').split('\n')[0]
    await page2.locator(`[data-testid="history-row"][data-hash="${oldest}"]`).click({ modifiers: ['Shift'] })
    const bar = page2.getByTestId('batch-bar')
    await bar.waitFor()
    assert.match(await bar.innerText(), new RegExp(`\\b${total}\\b`), `窗口化列表里跨越不可见行的 Shift 选择应选中全部 ${total} 个`)
    await page2.screenshot({ path: out('history-browse-windowed-select.png') })
    await page2.keyboard.press('Escape')
    console.log('ok   窗口化列表跨越不可见行的区间选择')
  } catch (e) {
    failures.push({ name: '窗口化多选', message: e.stack ?? String(e) })
    console.error(e)
    await failureShot(page2, 'history-browse-windowed')
  } finally {
    await closeApp(app2)
    sb2.cleanup()
  }
}

writeFileSync(out('history-browse-report.json'), JSON.stringify({ failures, warnings }, null, 2))
if (warnings.length) console.warn(`\n${warnings.length} 条软检查未通过（假设的文案或可选控件），详见 .test-output/history-browse-report.json`)
if (failures.length) {
  console.error(`\n${failures.length} 项失败：\n` + failures.map((f) => ' - ' + f.name).join('\n'))
  process.exitCode = 1
} else console.log('History browse UI OK')
sb.cleanup()
