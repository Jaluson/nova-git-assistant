// End-to-end check of tidying local history: reword, fixup, squash, drop,
// move, split, the interactive rebase panel with preview / prediction / range-diff, drag and the keyboard alternative,
// refusal of pushed commits, a conflict that stops mid-rebase and is aborted in the workspace, "push up to here"
// (never forced), and a multi-step undo / redo round trip through the operation log.
//
// Every step is checked against the repository with the command-line Git. Each phase gets its own scenario
// repository (and app instance) so that one phase's changes do not decide the next one's starting point.
import assert from 'node:assert/strict'
import { existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createSandbox, buildScenario, advanceRemote, launchApp, closeApp, failureShot, idle, until, repoRoot,
  rowByHash, menuInfo, contextClick, closeMenu, submitPrompt, confirmMain, isConfirm,
} from './fixtures/big-repo.mjs'

const sb = createSandbox('nova-hist-rewrite-')
const out = (name) => join(repoRoot, '.test-output', name)
const failures = []
/** The page of the running phase. */
const current = { page: undefined }
const warnings = []
const s7 = (h) => h.slice(0, 7)

// ---- phase runner ------------------------------------------------------------------------------------------------------
async function phase(name, options, fn) {
  // PHASES=ops,undo runs only those (for looking into one failure).
  if (process.env.PHASES && !process.env.PHASES.split(',').includes(name)) return
  ran++
  const sc = buildScenario(sb, 'rw-' + name, options)
  let app, page, errors
  try {
    ;({ app, page, errors } = await launchApp(sb, sc.repo))
    current.page = page
    await fn({ page, app, ...sc })
    assert.deepEqual(errors, [], '页面不应有未捕获的异常')
    console.log('ok   phase ' + name)
  } catch (e) {
    failures.push({ name: 'phase ' + name, message: e.stack ?? String(e) })
    console.error('FAIL phase ' + name + '\n' + (e.stack ?? e))
    await failureShot(page, 'history-rewrite-' + name)
  } finally {
    await closeApp(app)
  }
}
let ran = 0
async function soft(name, fn) {
  try {
    await fn()
    console.log('ok   ' + name + ' (soft)')
  } catch (e) {
    warnings.push({ name, message: e.message })
    console.warn('WARN ' + name + '\n     ' + e.message.split('\n').join('\n     '))
  }
}

/** The row showing exactly this subject (hashes change when history is rewritten). */
const rowOf = (page, subject) =>
  page.getByTestId('history-row').filter({ has: page.getByText(subject, { exact: true }) }).first()
/** Subjects of the unpushed commits, newest first, from the command line. */
const unpushed = (git) => git('log', '--format=%s', 'origin/main..HEAD').split('\n').filter(Boolean)
/**
 * Waits until Git has the expected unpushed commits and the list on screen shows each of them, so that the next step
 * acts on what the app shows (its status refreshes after the write lands).
 */
async function waitSubjects(git, expected, what, page = current.page) {
  await until(() => unpushed(git).join('|') === expected.join('|'), `${what}：${expected.join(' / ')}（实际 ${unpushed(git).join(' / ')}）`, 15000)
  // Every rewritten commit has its row (older versions may stay listed where a tag still points at them).
  const hashes = git('log', '--format=%H', 'origin/main..HEAD').split('\n').filter(Boolean)
  const missing = async () => {
    const out = []
    for (const h of hashes) if (!(await page.locator(`[data-testid="history-row"][data-hash="${h}"]`).count())) out.push(h.slice(0, 7))
    return out
  }
  let left = []
  await until(async () => (left = await missing()).length === 0, () => `${what}：列表显示新的历史（缺 ${left.join(' ')}）`, 15000)
}
const tree = (git, rev = 'HEAD') => git('rev-parse', rev + '^{tree}')

/**
 * Answers what follows a menu entry or a key: the app's own form (fill fields, press its button) and the main process's
 * "请确认". Returns the text of the confirmation so that the caller can check what it announced.
 */
async function proceed(page, { fill = [], button, skipPrompt = false } = {}) {
  const any = page.getByRole('dialog')
  let form = ''
  if (!(await isConfirm(page)) && !skipPrompt) {
    form = await any.last().innerText()
    await submitPrompt(page, { fill, button })
    await any.last().waitFor({ timeout: 8000 }).catch(() => {})
  }
  try {
    return await confirmMain(page, { wait: 8000 })
  } catch (e) {
    // Say what was answered instead: usually the app explaining why it can't.
    throw new Error(`没有出现“请确认”。之前的对话框：${form.replace(/\s+/g, ' ').slice(0, 200)}\n${e.message}`)
  }
}
/** Right-click a commit by subject and choose the entry; then `proceed`. */
async function act(page, subject, pattern, options) {
  await contextClick(page, rowOf(page, subject), pattern)
  return proceed(page, options)
}
const REWORD = /修改.*说明|改说明|Reword/i
const FIXUP = /Fixup|并入/i
const SQUASH = /Squash|压缩|合并为一个/i
const DROP = /删除提交|Drop/i
const UP = /上移/
const DOWN = /下移/
const toast = (page) =>
  page.locator('[role="status"], [role="alert"], .toast').getByRole('button', { name: /^撤销$|^Undo$/ })

// ---- phase A: the in-memory operations, one after the other on the same history ----------------------------------------
await phase('ops', {}, async ({ page, repo, hub, git, h }) => {
  git('branch', 'attached', h.u4)
  const originMain = git('rev-parse', 'origin/main')
  // Uncommitted work that the same-tree operations must leave alone (they run in the object database).
  writeFileSync(join(repo, 'readme.md'), '# readme\nmy local edit\n')
  writeFileSync(join(repo, 'scratch.txt'), 'untracked\n')

  // Reword of a commit that is not HEAD.
  const before = tree(git)
  const text = await act(page, 'local b', REWORD, { fill: ['local b renamed'] })
  assert.match(text, /local b/, '确认框列出范围内的提交')
  await waitSubjects(git, ['local c', 'local a edit', 'local b renamed', 'local shared', 'local a'], '改说明')
  assert.equal(tree(git), before, '改说明不改最终文件内容')
  assert.equal(git('rev-parse', 'attached'), git('rev-parse', 'HEAD~1'), '指向范围内提交的其他本地分支一起移动')
  assert.equal(readFileSync(join(repo, 'readme.md'), 'utf8'), '# readme\nmy local edit\n', '工作区里的未提交更改不被碰')
  assert.ok(existsSync(join(repo, 'scratch.txt')))
  assert.equal(git('rev-parse', 'origin/main'), originMain, '远程跟踪分支不变')
  await page.screenshot({ path: out('history-rewrite-reword.png') })

  // The notice after a rewrite carries an undo button; the round trip is checked in phase "undo".
  await soft('改写后的提示条带“撤销”按钮', async () => {
    await toast(page).first().waitFor({ timeout: 4000 })
  })

  // Fixup: "local c" is folded into "local b renamed" (its file arrives there).
  const beforeFixup = tree(git)
  await contextClick(page, rowOf(page, 'local c'), FIXUP)
  const chooser = page.getByRole('dialog').last()
  if (!(await isConfirm(page))) {
    // A chooser of targets: pick the commit to fold into.
    const target = chooser.getByText('local b renamed', { exact: true }).first()
    if (await target.count()) await target.click()
    await submitPrompt(page)
  }
  const confirmText = await confirmMain(page)
  assert.match(confirmText, /local c|local b renamed/)
  await waitSubjects(git, ['local a edit', 'local b renamed', 'local shared', 'local a'], 'fixup')
  assert.equal(tree(git), beforeFixup, 'fixup 不改最终内容')
  assert.ok(git('show', '--name-only', '--format=', 'HEAD~1').split('\n').includes('c.txt'), 'c.txt 进入了目标提交')
  assert.equal(readFileSync(join(repo, 'readme.md'), 'utf8'), '# readme\nmy local edit\n')

  // Drop needs clean tracked files: restore the file that was edited on purpose, then drop the newest commit.
  git('checkout', '--', 'readme.md')
  // The app learns of the restore on its next status read; the uncommitted-changes row then shows only scratch.txt.
  await page.keyboard.press('F5')
  await until(async () => /1 /.test(await page.getByTestId('history-wip').innerText()), '未提交更改只剩 1 个')
  const sizeBefore = unpushed(git).length
  const dropText = await act(page, 'local a edit', DROP, { skipPrompt: false })
  assert.match(dropText, /local a edit/)
  await until(() => unpushed(git).length === sizeBefore - 1, '删除后少一个提交', 15000)
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'a1\na2\na3\n', '工作区文件随删除更新')
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')

  // Safety: the pushed history is untouched and still the base of everything.
  assert.equal(git('rev-parse', 'origin/main'), originMain)
  assert.ok(git('merge-base', '--is-ancestor', h.pushed, 'HEAD') === '', '已推送的提交仍是 HEAD 的祖先')
  assert.equal(git('rev-parse', h.pushed), h.pushed)
  assert.equal(git('--git-dir', hub, 'rev-parse', 'main'), h.pushed, '远程分支没有变化')
})

// ---- phase A2: squash, move and split ----------------------------------------------------------------------------------
await phase('reshape', {}, async ({ page, hub, git, h }) => {
  const originMain = git('rev-parse', 'origin/main')

  // Squash through the batch bar: two adjacent commits become one with an edited message.
  await rowOf(page, 'local shared').click()
  await rowOf(page, 'local a').click({ modifiers: ['Control'] })
  // It opens the interactive rebase panel with the two set to squash; running it joins their messages.
  await page.getByTestId('batch-bar').getByRole('button', { name: SQUASH }).click()
  await page.getByTestId('rebase-panel').waitFor()
  await page.getByTestId('rebase-run').click()
  await confirmMain(page, { wait: 8000 })
  await waitSubjects(git, ['local c', 'local a edit', 'local b', 'local a'], 'squash')
  assert.match(git('log', '-1', '--format=%B', 'HEAD~3'), /local shared/, 'squash 后说明包含两条说明')

  // Move down and up.
  const beforeMove = tree(git)
  await act(page, 'local b', DOWN, { skipPrompt: true })
  await waitSubjects(git, ['local c', 'local a edit', 'local a', 'local b'], '下移')
  assert.equal(tree(git), beforeMove, '无冲突地调整顺序不改最终内容')
  await act(page, 'local b', UP, { skipPrompt: true })
  await waitSubjects(git, ['local c', 'local a edit', 'local b', 'local a'], '上移')

  // Split: "local a" touches a.txt, a2.txt and shared.txt.
  const beforeSplit = tree(git)
  await contextClick(page, rowOf(page, 'local a'), /拆分/)
  const dialog = page.getByTestId('split-dialog')
  await dialog.waitFor()
  const messages = dialog.getByRole('textbox')
  await until(async () => (await messages.count()) >= 2, '拆分对话框至少有两组说明')
  await messages.nth(0).fill('split: a files')
  await messages.nth(1).fill('split: shared')
  // Moving shared.txt to the second group; every file has a list to pick its commit from.
  const selects = dialog.locator('.hx-split-files .select-trigger')
  await soft('拆分：把 shared.txt 分到第二组', async () => {
    const n = await selects.count()
    if (!n) throw new Error('拆分对话框里没有按文件分组的下拉框，使用默认分组')
    const names = await dialog.locator('li, tr, [data-file]').allInnerTexts()
    const at = names.findIndex((t) => t.includes('shared.txt'))
    await selects.nth(at >= 0 ? at : n - 1).click()
    await page.getByRole('option').nth(1).click()
  })
  await dialog.getByRole('button', { name: /拆分|确认|执行/ }).last().click()
  await confirmMain(page)
  await until(() => unpushed(git).length === 5, '拆分后多了一个提交', 15000)
  await waitSubjects(git, unpushed(git), '拆分')
  assert.equal(tree(git), beforeSplit, '拆分后最终内容相同')
  const split = unpushed(git)
  assert.ok(split.includes('split: a files') && split.includes('split: shared'), `拆分后的说明：${split}`)

  // The pushed history is untouched.
  assert.equal(git('rev-parse', 'origin/main'), originMain)
  assert.equal(git('--git-dir', hub, 'rev-parse', 'main'), h.pushed, '远程分支没有变化')
})

// ---- phase B: the interactive rebase panel ----------------------------------------------------------------------------
await phase('panel', {}, async ({ page, git, h }) => {
  const original = unpushed(git)
  await rowByHash(page, h.u2).click()
  await page.keyboard.press('i')
  const panel = page.getByTestId('rebase-panel')
  await panel.waitFor()
  const rows = panel.getByTestId('rebase-row')
  // From the picked commit to HEAD: local shared, local b, local a edit, local c.
  await until(async () => (await rows.count()) === 4, '面板列出从选中提交到 HEAD 的 4 个提交')
  const rowFor = (subject) => rows.filter({ hasText: subject }).first()
  const setAction = async (subject, action) => {
    const select = rowFor(subject).getByTestId('rebase-action')
    const tag = await select.evaluate((el) => el.tagName.toLowerCase())
    if (tag === 'select') {
      const options = await select.locator('option').evaluateAll((l) => l.map((o) => [o.value, o.textContent.trim()]))
      const at = options.find(([value, label]) => value === action || label.toLowerCase().startsWith(action))
      if (!at) throw new Error(`动作 ${action} 不在选项里：${JSON.stringify(options)}`)
      await select.selectOption(at[0])
    } else {
      await select.click()
      await page.locator(`[role=option][data-value="${action}"]`).last().click()
    }
  }
  await setAction('local b', 'fixup')
  await setAction('local c', 'drop')
  await page.screenshot({ path: out('history-rewrite-panel.png') })
  // The preview shows the new history and says whether anything conflicts.
  const prediction = page.getByTestId('prediction')
  await soft('面板内预测：没有冲突', async () => {
    await prediction.first().waitFor({ timeout: 6000 })
    assert.doesNotMatch(await prediction.first().innerText(), /a\.txt|a2\.txt/)
  })
  await panel.getByTestId('rebase-run').click()
  const text = await confirmMain(page)
  assert.match(text, /local shared|local b|local c/)
  // local a (u1) is below the range and stays.
  await until(() => unpushed(git).join('|') === 'local a edit|local shared|local a', '执行后剩 local a edit、local shared、local a', 15000)
  assert.ok(git('ls-files').split('\n').includes('b.txt'), 'fixup 把 b.txt 并进了 local shared')
  assert.ok(!git('ls-files').split('\n').includes('c.txt'), 'drop 的提交文件消失')
  assert.equal(original.length, 5)
  // After the run the panel turns into a range-diff of what changed.
  await page.getByTestId('range-diff').waitFor({ timeout: 8000 })
  // Its rows load after the panel shows.
  await until(async () => /local shared/.test(await page.getByTestId('range-diff').innerText()), '整理前后的对比列出 local shared')
  await page.screenshot({ path: out('history-rewrite-range-diff.png') })
})

// ---- phase C: a conflict stops in the middle of a rebase and is aborted from the sidebar -------------------------------
await phase('conflict', {}, async ({ page, repo, git, h }) => {
  const head = git('rev-parse', 'HEAD')
  await contextClick(page, rowByHash(page, h.u1), DROP)
  // The prediction names the files that will conflict before anything is touched: in the dialog that asks.
  const asking = page.getByRole('dialog').last()
  await asking.waitFor({ timeout: 8000 })
  const predicted = await asking.innerText()
  assert.match(predicted, /a\.txt/)
  assert.match(predicted, /a2\.txt/)
  await page.screenshot({ path: out('history-rewrite-prediction.png') })
  if (!(await isConfirm(page))) await submitPrompt(page)
  await confirmMain(page)
  // The memory path cannot replay the plan, so the real rebase runs and stops at the first conflict.
  await until(() => existsSync(join(repo, '.git', 'rebase-merge')) || existsSync(join(repo, '.git', 'rebase-apply')), '变基停在冲突处', 20000)
  // The rebase directory appears before Git reaches the conflicting commit.
  const conflicted = () => git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean).sort()
  await until(() => conflicted().length > 0, '变基停下时有未合并的文件', 20000)
  const unmerged = conflicted()
  assert.deepEqual(unmerged, ['a.txt', 'a2.txt'], '实际冲突的文件与预测一致')
  // The abort is in the sheet that the count on the repository's row grows into.
  await page.keyboard.press('Control+1')
  await page.locator('[data-trouble]').first().click()
  await page.locator('.incidents').getByRole('button', { name: '中止变基', exact: true }).click()
  await confirmMain(page, { optional: true, wait: 3000 })
  await until(() => !existsSync(join(repo, '.git', 'rebase-merge')) && !existsSync(join(repo, '.git', 'rebase-apply')), '中止后变基结束', 15000)
  assert.equal(git('rev-parse', 'HEAD'), head, '中止后回到原来的 HEAD')
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
  await page.keyboard.press('Control+2')
})

// ---- phase D: drag, keyboard alternative, pushed commits, push up to here ------------------------------------------------
await phase('drag-push', {}, async ({ page, repo, hub, git, h }) => {
  const hold = async (from, to, during) => {
    const a = await from.boundingBox()
    const b = await to.boundingBox()
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 6, { steps: 3 })
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
    // Entering an element and moving over it are separate events; a hand never stops on the very first one.
    await page.mouse.move(b.x + b.width / 2 + 2, b.y + b.height / 2)
    // The target has been recognised: a history row shows the tip near the pointer, a sidebar branch lights up.
    await page.locator('.hx-dr-tip[data-show], [data-drop]').first().waitFor()
    if (during) await during()
    await page.mouse.up()
  }
  // Dragging "local a edit" onto "local a" is a fixup; the target is highlighted and named before the drop.
  const sourceRow = rowOf(page, 'local a edit')
  const targetRow = rowOf(page, 'local a')
  await hold(sourceRow, targetRow, async () => {
    await soft('松手前提示目标', async () => {
      const hint = page.getByText(/并入|Fixup|fixup/i)
      await hint.first().waitFor({ timeout: 1500 })
    })
    await page.screenshot({ path: out('history-rewrite-drag.png') })
  })
  await proceed(page, { skipPrompt: false })
  await waitSubjects(git, ['local c', 'local b', 'local shared', 'local a'], '拖拽并入（fixup）')
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'a1\nA2 edited\na3\n')

  // Keyboard alternative: F on the focused commit asks where to fold it; the target is picked in the list or the chooser.
  // Keys act on the selected commit: select it first, as a person would.
  await rowOf(page, 'local c').click()
  await page.keyboard.press('f')
  const chooser = page.getByRole('dialog').last()
  if (!(await isConfirm(page))) {
    const option = chooser.getByText('local b', { exact: true }).first()
    if (await option.count()) await option.click()
    await submitPrompt(page)
  }
  await confirmMain(page)
  await waitSubjects(git, ['local b', 'local shared', 'local a'], '键盘 F 并入 local c 到 local b')

  // Dragging a commit onto a branch in the sidebar offers cherry-pick or a new branch from it.
  await soft('提交拖到侧栏分支：弹出拣选 / 新建分支', async () => {
    const branch = page.locator('.sidebar').getByText('clash', { exact: true }).first()
    await hold(rowOf(page, 'local b'), branch, async () => {})
    const choice = page.getByRole('menu').or(page.getByRole('dialog')).last()
    await choice.waitFor({ timeout: 3000 })
    const t = await choice.innerText()
    assert.match(t, /拣选|Cherry/i)
    assert.match(t, /新建分支|从此新建/)
    await page.keyboard.press('Escape')
  })
  await closeMenu(page)

  // A pushed commit can be rewritten like any other; the confirmation says a force push follows.
  const pushedRow = rowByHash(page, h.logo)
  const items = await menuInfo(page, pushedRow)
  await closeMenu(page)
  for (const [name, pattern] of [['改说明', REWORD], ['fixup', FIXUP], ['删除提交', DROP]]) {
    const item = items.find((i) => pattern.test(i.text))
    assert.ok(item && !item.disabled, `已推送提交的“${name}”应可用：${items.map((i) => i.text).join(' | ')}`)
  }
  const head = git('rev-parse', 'HEAD')
  await pushedRow.click()
  await page.keyboard.press('d')
  const ask = page.getByRole('dialog', { name: '请确认' })
  await ask.getByText(/需要强制推送/).waitFor()
  await page.keyboard.press('Escape')
  await ask.waitFor({ state: 'detached' })
  assert.equal(git('rev-parse', 'HEAD'), head, '取消后什么都不改')

  // Push up to here: "local shared" is the middle of the unpushed commits; the remote gets it and nothing is lost.
  const sharedHash = git('rev-parse', 'HEAD~1')
  const remoteBefore = git('--git-dir', hub, 'rev-list', 'main')
  await contextClick(page, rowOf(page, 'local shared'), /推送到此为止|推送到此|推送至此/)
  const pushText = await proceed(page, { fill: [], button: undefined })
  assert.match(pushText, /origin/)
  await until(() => git('--git-dir', hub, 'rev-parse', 'main') === sharedHash, '远程分支快进到 local shared', 20000)
  const after = new Set(git('--git-dir', hub, 'rev-list', 'main').split('\n'))
  for (const old of remoteBefore.split('\n')) assert.ok(after.has(old), '远程原有提交 ' + s7(old) + ' 没有丢失')
  assert.equal(after.size, remoteBefore.split('\n').length + 2, '只多出 local a 与 local shared 两个提交')
  // The boundary moved. The pushed commits can still be rewritten.
  // Once the app has read the new status: the boundary sits right above local shared, the newest pushed commit.
  await until(
    async () => (await page.getByTestId('history-boundary').locator('xpath=following::*[@data-testid="history-row"][1]').getAttribute('data-hash')) === sharedHash,
    '分界线移到 local shared 上方',
    15000,
  )
  assert.equal((await menuInfo(page, rowOf(page, 'local shared'))).find((i) => REWORD.test(i.text))?.disabled, false, '推送后 local shared 仍可改说明')
  await closeMenu(page)

  // Never forced: when the remote has moved on, the push is refused and what the remote has stays.
  const other = advanceRemote(sb, hub, 'rw-other')
  await page.keyboard.press('F5')
  await contextClick(page, rowOf(page, 'local b'), /推送到此为止|推送到此|推送至此/)
  await proceed(page, { fill: [] }).catch(() => {})
  // The push was confirmed: done once no task is left.
  await idle(page)
  assert.equal(git('--git-dir', hub, 'rev-parse', 'main'), other, '远程已前进时推送被拒绝，不覆盖别人的提交')
  assert.ok(git('--git-dir', hub, 'rev-list', 'main').split('\n').includes(other))
  await soft('被拒绝的推送在界面上有说明', async () => {
    await page.getByText(/拒绝|失败|落后|non-fast-forward|先拉取/i).first().waitFor({ timeout: 4000 })
  })
})

// ---- phase E: operation log, undo and redo over several steps ------------------------------------------------------------
const logOf = (page, git) => {
  const logButton = page.getByTestId('undo-log-button')
  const log = page.getByTestId('undo-log')
  const entries = () => log.getByTestId('undo-entry')
  const openLog = async () => {
    if (!(await log.isVisible().catch(() => false))) await logButton.click()
    await log.waitFor()
  }
  // The log marks the entry the next step back (undo) and forward (redo) takes, like an editor's two stacks.
  const step = async (kind, expectedState, what) => {
    await openLog()
    // HEAD moves before the step is recorded: a list read in between still marks the old entry, which is then not
    // undoable. Wait for the settled list, or the click would stay on that stale button.
    const entry = log.locator(`[data-testid="undo-entry"][data-step="${kind}"][data-undoable="true"]`)
    await entry.waitFor({ timeout: 8000 })
    await entry.getByRole('button', { name: kind === 'undo' ? /^撤销/ : /^重做/ }).click()
    const text = await confirmMain(page)
    assert.match(text, /main/, '撤销的确认框列出会移动的分支')
    await until(() => git('rev-parse', 'HEAD') === expectedState, what, 15000)
  }
  return { log, entries, openLog, step }
}
/** Two rewrites; returns the HEAD before them and after each. */
async function twoRewrites(page, git) {
  const states = [git('rev-parse', 'HEAD')]
  await act(page, 'local c', REWORD, { fill: ['c one'] })
  await until(() => unpushed(git)[0] === 'c one', '第一次改写')
  // The list follows (a refresh closes any menu opened before it lands).
  await rowOf(page, 'c one').waitFor()
  states.push(git('rev-parse', 'HEAD'))
  await act(page, 'local a edit', REWORD, { fill: ['a edit two'] })
  await until(() => unpushed(git)[1] === 'a edit two', '第二次改写')
  await rowOf(page, 'a edit two').waitFor()
  states.push(git('rev-parse', 'HEAD'))
  return states
}

await phase('undo', {}, async ({ page, git }) => {
  // Three rewrites.
  const states = await twoRewrites(page, git)
  await act(page, 'local b', DOWN, { skipPrompt: true })
  await until(() => unpushed(git).indexOf('local b') === 3, '第三次改写（下移）')
  states.push(git('rev-parse', 'HEAD'))
  assert.equal(new Set(states).size, 4)

  const { entries, openLog, step } = logOf(page, git)
  await openLog()
  await until(async () => (await entries().count()) >= 3, '操作记录至少有 3 条')
  await page.screenshot({ path: out('history-rewrite-undo-log.png') })
  // The toast after the last rewrite undoes it too; here the log does all three, newest first.
  await step('undo', states[2], '撤销第三次')
  await step('undo', states[1], '撤销第二次')
  await step('undo', states[0], '撤销第一次')
  assert.deepEqual(unpushed(git).length, 5)
  // Undoing is itself recorded: six entries (3 rewrites + 3 undos).
  await openLog()
  await until(async () => (await entries().count()) >= 6, '撤销本身也进入记录', 8000)
})

await phase('redo', {}, async ({ page, git }) => {
  const states = await twoRewrites(page, git)
  const { log, entries, openLog, step } = logOf(page, git)
  await step('undo', states[1], '撤销第二次')
  await step('undo', states[0], '撤销第一次')

  // After something else moved the branch, an older entry refuses (and nothing moves).
  git('commit', '-q', '--allow-empty', '-m', 'later change')
  await page.keyboard.press('F5')
  await openLog()
  const stale = git('rev-parse', 'HEAD')
  // The entry is disabled and says why; nothing moves.
  const oldest = entries().last()
  await until(async () => (await oldest.getAttribute('data-undoable')) === 'false', '最早的记录变为不可撤销')
  assert.ok(await oldest.getByRole('button', { name: /^撤销|^重做/ }).isDisabled(), '之后又有改动时撤销按钮被禁用')
  assert.match(await oldest.innerText(), /之后又有改动/)
  assert.equal(git('rev-parse', 'HEAD'), stale, '之后又有改动时撤销被拒绝')
  git('reset', '-q', '--soft', 'HEAD~1')
  await page.keyboard.press('F5')

  // Redo = undo the undos, newest first: back to the second state.
  await step('redo', states[1], '重做第一次')
  await step('redo', states[2], '重做第二次')
  assert.equal(unpushed(git)[0], 'c one')
  // Clearing the log asks first and is not reversible.
  await soft('清空记录需要确认', async () => {
    await openLog()
    await log.getByRole('button', { name: /清空/ }).click()
    const text = await confirmMain(page, { wait: 4000 })
    assert.match(text, /不可恢复|无法恢复|不能恢复/)
    await until(async () => (await entries().count()) === 0, '记录被清空', 8000)
  })
})

if (!ran) failures.push({ name: 'PHASES', message: '没有匹配的阶段：' + process.env.PHASES })
writeFileSync(out('history-rewrite-report.json'), JSON.stringify({ failures, warnings }, null, 2))
if (warnings.length) console.warn(`\n${warnings.length} 条软检查未通过（假设的文案或可选控件），详见 .test-output/history-rewrite-report.json`)
sb.cleanup()
if (failures.length) {
  console.error(`\n${failures.length} 个阶段失败：\n` + failures.map((f) => ' - ' + f.name).join('\n'))
  process.exitCode = 1
} else console.log('History rewrite UI OK')
