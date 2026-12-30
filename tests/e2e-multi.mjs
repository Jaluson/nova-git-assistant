import { seedProfile } from './profile.mjs'
// End-to-end check of working with many repositories: folder scan, overview, workspaces, safe batch operations and
// one branch for a whole workspace.
import { electron } from './fixtures/electron.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { unfold } from './menu.mjs'

const base = mkdtempSync(join(tmpdir(), 'nova-multi-ui-')),
  profile = join(base, 'profile'),
  hub = join(base, 'hub.git'),
  seed = join(base, 'seed'),
  projects = join(base, 'projects')
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^GIT_|^ELECTRON_RUN_AS_NODE/i.test(key)),
)
Object.assign(env, {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(base, 'config'),
  GIT_CEILING_DIRECTORIES: base,
})
writeFileSync(env.GIT_CONFIG_GLOBAL, '[init]\n defaultBranch=main\n[user]\n name=Developer\n email=test@example.invalid\n')
mkdirSync(profile)
seedProfile(profile)
mkdirSync(projects)
mkdirSync('.test-output', { recursive: true })
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
const commit = (cwd, file, text) => {
  writeFileSync(join(cwd, file), text)
  git(cwd, 'add', '.')
  git(cwd, 'commit', '-qm', `${file} ${text}`)
}
git(base, 'init', '-q', '--bare', hub)
mkdirSync(seed)
git(seed, 'init', '-q')
commit(seed, 'readme.md', 'one')
git(seed, 'remote', 'add', 'origin', hub)
git(seed, 'push', '-q', '-u', 'origin', 'main')
const at = (name) => join(projects, name)
for (const name of ['beta', 'delta']) git(projects, 'clone', '-q', hub, name)
mkdirSync(at('gamma'))
git(at('gamma'), 'init', '-q')
// Not offered by the scan: dependencies are skipped and nested repositories are left alone.
mkdirSync(join(projects, 'node_modules', 'lib'), { recursive: true })
git(join(projects, 'node_modules', 'lib'), 'init', '-q')
// The hub moves on, so beta and delta fall behind; delta also has an uncommitted tracked change.
commit(seed, 'readme.md', 'two')
git(seed, 'push', '-q')
writeFileSync(join(at('delta'), 'readme.md'), 'dirty\n')
// alpha starts from the new tip and is one commit ahead.
git(projects, 'clone', '-q', hub, 'alpha')
commit(at('alpha'), 'alpha.txt', 'a1')
mkdirSync(join(at('alpha'), 'vendor-copy'))
git(join(at('alpha'), 'vendor-copy'), 'init', '-q')
writeFileSync(join(at('alpha'), '.git', 'info', 'exclude'), 'vendor-copy/\n')

let app, page
const errors = []
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first()
const escape = async () => {
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
}
try {
  app = await electron.launch({ args: [`--user-data-dir=${profile}`, '.'], env, timeout: 18000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, projects)
  // The overview opens from the keyboard even before there is a repository.
  await page.getByRole('button', { name: '工作空间总览' }).and(page.locator(':enabled')).waitFor()
  await page.keyboard.press('Control+Shift+O')
  const overview = page.getByRole('region', { name: '工作空间总览' })
  /** The row of the open repository in the sidebar: the tab names its workspace, not it. */
  const chosen = (name) => page.locator('.sidebar .tree.chosen [data-name-of]').getByText(name, { exact: true })
  const inWorkspace = (name) => page.locator('.tab[data-open] strong', { hasText: new RegExp(`^${name}$`) })
  const actions = overview.getByRole('toolbar', { name: '批量操作' })
  const all = overview.getByRole('checkbox', { name: '全选当前列表' })
  await overview.getByText('还没有仓库').waitFor()
  assert.equal(await overview.getByRole('toolbar').count(), 0)
  assert.equal(await overview.getByRole('searchbox').count(), 0)
  assert.equal(await button('刷新', overview).count(), 0)
  for (const name of ['打开仓库', '初始化仓库', '克隆仓库', '关闭总览']) await button(name, overview).waitFor()
  await button('扫描添加', overview.locator('.ov-empty')).click()
  const scan = page.getByRole('dialog', { name: '扫描添加仓库' })
  await scan.getByText('找到 4 个仓库').waitFor()
  assert.deepEqual(await scan.locator('.ov-found strong').allTextContents(), ['alpha', 'beta', 'delta', 'gamma'])
  await scan.getByLabel('放入工作空间').fill('工作')
  await button('添加 4 个仓库', scan).click()
  await page.getByText('已添加 4 个仓库').waitFor()
  // A path the scan did not find is refused, whatever the window sends.
  const refused = await page.evaluate(() =>
    window.nova.manage({ op: 'addMany', paths: ['/somewhere/else'] }).then(
      () => '',
      (e) => String(e),
    ),
  )
  assert.match(refused, /只能添加扫描找到的目录/)
  const rows = overview.locator('tbody tr:not(.ov-ws)')
  const headings = overview.locator('tbody tr.ov-ws')
  const row = (name) => rows.filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) })
  await page.waitForFunction(() => document.querySelectorAll('.overview tbody tr:not(.ov-ws) .chip').length === 4)
  assert.equal(await rows.count(), 4)
  assert.equal(await headings.count(), 1)
  await headings.getByText('工作', { exact: true }).waitFor()
  await headings.getByText('4 个仓库').waitFor()
  await row('alpha').getByText('↑1').waitFor()
  await row('delta').locator('.ov-num').first().getByText('1').waitFor()
  assert.equal(await actions.count(), 0)
  await page.screenshot({ path: '.test-output/overview.png' })

  // The first selection reveals the actions without shifting the next checkbox. Filtering it out hides them.
  const betaCheck = row('beta').getByLabel('选择 beta')
  const betaTop = () => betaCheck.evaluate((el) => el.getBoundingClientRect().top - el.closest('.overview').getBoundingClientRect().top)
  const top = await betaTop()
  await row('alpha').getByLabel('选择 alpha').check()
  await actions.getByText('已选 1 个').waitFor()
  assert.ok(Math.abs((await betaTop()) - top) < 1)
  const query = overview.getByRole('searchbox')
  await query.fill('beta')
  await actions.waitFor({ state: 'detached' })
  await query.fill('')
  await actions.getByText('已选 1 个').waitFor()

  // Fetch everything: the repository without a remote is skipped and says why; beta now shows it is behind.
  await all.check()
  await actions.getByText('已选 4 个').waitFor()
  await button('Fetch', actions).click()
  await page.getByText('批量 Fetch：成功 3 个，跳过 1 个').waitFor()
  await row('gamma').getByText('跳过 Fetch：没有远程仓库').waitFor()
  await row('beta').getByText('↓1').waitFor()
  await overview.getByRole('button', { name: /^落后/ }).click()
  await page.waitForFunction(() => document.querySelectorAll('.overview tbody tr:not(.ov-ws)').length === 2)
  await actions.getByText('已选 2 个').waitFor()
  // A hidden selection is excluded from the batch plan even when every row was originally checked.
  const pull = page.getByRole('dialog', { name: '批量 Pull' })
  await button('Pull', actions).click()
  await pull.getByText('跳过 1 个仓库').waitFor()
  assert.deepEqual(await pull.locator('.ov-plan').first().locator('strong').allTextContents(), ['beta'])
  await escape()
  await overview.getByRole('button', { name: /^全部/ }).click()

  // Pull lists its plan first and leaves out the repository with uncommitted changes.
  await actions.getByText('已选 4 个').waitFor()
  await button('Pull', actions).click()
  await pull.waitFor()
  assert.deepEqual(await pull.locator('.ov-plan').first().locator('strong').allTextContents(), ['alpha', 'beta'])
  await pull.getByText('跳过 2 个仓库').click()
  await pull.getByText('有未提交的已跟踪更改').waitFor()
  await button('Pull 2 个仓库', pull).click()
  await page.getByText('批量 Pull：成功 2 个，跳过 2 个').waitFor()
  await all.uncheck()
  await actions.waitFor({ state: 'detached' })
  assert.equal(git(at('beta'), 'rev-parse', 'HEAD'), git(hub, 'rev-parse', 'main'))
  assert.equal(git(at('delta'), 'status', '--porcelain'), 'M readme.md')

  // A push refused in one repository (here by its hook) fails only there; the other one goes through.
  commit(at('beta'), 'beta.txt', 'b1')
  writeFileSync(join(at('beta'), '.git', 'hooks', 'pre-push'), '#!/bin/sh\necho rejected >&2\nexit 1\n', { mode: 0o755 })
  await button('刷新', overview).click()
  await row('beta').getByText('↑1').waitFor()
  await row('alpha').getByLabel('选择 alpha').check()
  await betaCheck.check()
  await overview.getByText('已选 2 个').waitFor()
  // The main process asks once, in the app's own dialog that lists each branch and target.
  await button('Push', actions).click()
  const ask = page.getByRole('dialog', { name: '请确认' })
  await ask.waitFor()
  const asked = [[await ask.locator('.ask-head span').innerText(), await ask.locator('.ask-detail').innerText()]]
  await ask.getByRole('button', { name: '确认', exact: true }).click()
  await ask.waitFor({ state: 'detached' })
  await page.getByText('批量 Push：成功 1 个，失败 1 个').waitFor()
  await row('alpha').getByText('Push 完成').waitFor()
  await row('beta').getByText(/Push 失败/).waitFor()
  await button('重试', row('beta')).waitFor()
  assert.deepEqual(asked, [['推送 2 个仓库的当前分支？', 'alpha：main → origin/main（1 个提交）\nbeta：main → origin/main（1 个提交）']])
  assert.match(git(hub, 'log', '--format=%s', 'main'), /alpha\.txt a1/)
  await page.screenshot({ path: '.test-output/overview-results.png' })

  // Workspaces: moving a repository out of one is one prompt away, and each has its heading in the overview.
  await row('gamma').getByLabel('选择 gamma').check()
  await row('alpha').getByLabel('选择 alpha').uncheck()
  await betaCheck.uncheck()
  await button('移到工作空间…', overview).click()
  await page.getByLabel('工作空间名称').fill('')
  await button('保存').click()
  await page.waitForFunction(() => document.querySelectorAll('.overview tbody tr.ov-ws').length === 2)
  await headings.filter({ hasText: '默认' }).getByText('1 个仓库').waitFor()
  await headings.filter({ hasText: '工作' }).getByText('3 个仓库').waitFor()
  const pickGroup = async (name) => {
    await overview.getByRole('button', { name: /^按工作空间筛选/ }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await pickGroup('工作')
  await page.waitForFunction(() => document.querySelectorAll('.overview tbody tr:not(.ov-ws)').length === 3)
  await pickGroup('所有工作空间')

  // Opening a repository from the overview closes it and shows that repository's workspace.
  await row('delta').hover()
  await button('打开 delta', row('delta')).click()
  await overview.waitFor({ state: 'detached' })
  await inWorkspace('工作').waitFor()
  await chosen('delta').waitFor()
  await page.getByText('readme.md', { exact: true }).first().waitFor()
  const sidebar = page.locator('.sidebar')
  const listed = () => sidebar.locator('.repo-row [data-name-of]').allTextContents()
  assert.deepEqual((await listed()).sort(), ['alpha', 'beta', 'delta'])

  // Switching branch with uncommitted changes asks first; "stash and switch" keeps them in the stash list.
  git(at('delta'), 'branch', 'topic', 'origin/main')
  await page.keyboard.press('F5')
  const live = page.locator('.sidebar .repo-node[data-live]')
  const topic = live.locator('.tree').getByText('topic', { exact: true })
  await topic.dblclick()
  const asking = page.locator('dialog[open]')
  await asking.getByText(/当前有 1 个文件的改动还没提交/).waitFor()
  await button('储藏后切换', asking).click()
  // The others in the workspace stay on main, which the branch button says.
  await page.locator('.bar .branch').getByText('多个分支').waitFor()
  assert.equal(git(at('delta'), 'branch', '--show-current'), 'topic')
  assert.match(git(at('delta'), 'stash', 'list'), /切换到 topic 前自动储藏（来自 main）/)
  assert.equal(git(at('delta'), 'status', '--porcelain'), '')
  // The search box narrows branches as well as repositories.
  const search = page.getByRole('searchbox', { name: '搜索仓库和分支' })
  await search.fill('topi')
  await live.locator('.tree').getByText('main', { exact: true }).waitFor({ state: 'detached' })
  await search.fill('')

  // Comparing two branches: commits only one side has, then the files and their diff.
  await live.locator('.tree').getByText('main', { exact: true }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: '与 topic 比较' }).click()
  const compare = page.getByRole('region', { name: '比较分支' })
  await compare.getByText('main 只是落后于 topic').waitFor()
  await button('交换两边', compare).click()
  await compare.getByText(/topic 领先 1 · 落后 0 · 1 个文件/).waitFor()
  await compare.getByRole('list', { name: '改动的文件' }).getByText('readme.md').waitFor()
  await compare.locator('.ws-diff').getByText('two', { exact: true }).waitFor()
  await button('提交 1', compare).click()
  await compare.getByText('readme.md two').waitFor()
  await page.screenshot({ path: '.test-output/compare.png' })
  await button('关闭比较', compare).click()
  await compare.waitFor({ state: 'detached' })

  // Worktrees: a second folder with another branch, opened as its own repository entry and removed again.
  await page.getByRole('button', { name: '添加仓库、分支、工作树或远程' }).click()
  await page.getByRole('menuitem', { name: '新建工作树…' }).click()
  const form = page.locator('dialog[open]')
  await form.getByLabel('分支').fill('wt-feature')
  // The location follows the branch name until it is edited.
  assert.equal(await form.getByLabel('位置').inputValue(), join(projects, 'delta-wt-feature'))
  await form.getByLabel('位置').fill(join(projects, 'delta-wt'))
  await form.getByLabel('分支').fill('wt-feature')
  assert.equal(await form.getByLabel('位置').inputValue(), join(projects, 'delta-wt'))
  await button('创建并打开', form).click()
  // Its row may sit in a folded section.
  await page.locator('.sidebar .tree.chosen', { hasText: 'delta-wt' }).waitFor({ state: 'attached' })
  assert.equal(git(join(projects, 'delta-wt'), 'branch', '--show-current'), 'wt-feature')
  const trees = live.locator('.group-wrap', { has: page.locator('summary', { hasText: '工作树' }) })
  await unfold(live, '工作树')
  await trees.locator('.tree').nth(1).waitFor()
  assert.equal(await trees.locator('.tree.chosen').innerText().then((t) => t.includes('delta-wt')), true)
  await page.screenshot({ path: '.test-output/worktrees.png' })
  // topic is checked out in delta, so here it opens that worktree instead of switching.
  await live.getByRole('button', { name: '在其他工作树中检出 topic' }).dblclick()
  await chosen('delta').first().waitFor()
  await trees.locator('.tree', { hasText: 'delta-wt' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除工作树…' }).click()
  const removeAsk = page.getByRole('dialog', { name: '请确认' })
  await removeAsk.waitFor()
  assert.deepEqual([await removeAsk.locator('.ask-head span').innerText()], ['删除工作树？'])
  await removeAsk.getByRole('button', { name: '确认', exact: true }).click()
  await trees.locator('.tree').getByText('delta-wt').waitFor({ state: 'detached' })
  assert.equal(existsSync(join(projects, 'delta-wt')), false)
  await page.waitForFunction(() =>
    window.nova.manage({ op: 'load' }).then((s) => !s.repos.some((r) => r.name === 'delta-wt')),
  )

  // Double-clicking a remote branch that a local branch already tracks switches to that branch.
  git(at('delta'), 'switch', '-q', 'topic')
  await page.keyboard.press('F5')
  await page.locator('.bar .branch').getByText('多个分支').waitFor()
  await unfold(live, '远程')
  const originMain = live.getByRole('button', { name: 'origin/main 分支操作' }).locator('xpath=..')
  assert.match(await originMain.locator('button').first().getAttribute('data-tip'), /双击切换到跟踪它的本地分支 main/)
  await originMain.locator('button').first().dblclick()
  await page.locator('.bar .branch').getByText('main', { exact: true }).waitFor()
  assert.equal(git(at('delta'), 'branch', '--show-current'), 'main')
  assert.equal(await page.getByText(/already exists/).count(), 0)

  // A repository with hundreds of branches lists the first 300 until asked for all.
  const head = git(at('delta'), 'rev-parse', 'HEAD')
  execFileSync('git', ['update-ref', '--stdin'], {
    cwd: at('delta'),
    env,
    input: Array.from({ length: 320 }, (_, i) => `create refs/heads/many/b${String(i).padStart(3, '0')} ${head}\n`).join(''),
  })
  await page.keyboard.press('F5')
  const more = page.getByRole('button', { name: /^显示全部 \d+ 个$/ })
  await more.waitFor()
  assert.equal(await page.getByText('b319', { exact: true }).count(), 0)
  await more.click()
  await page.getByText('b319', { exact: true }).first().waitFor()

  // The repository tree: another repository unfolds in place with its branches, remotes and worktrees,
  // without becoming the open repository; a branch of it opens it and checks the branch out.
  git(at('beta'), 'branch', 'side')
  const node = (name) =>
    page.locator('.sidebar .repo-node', { has: page.locator('.repo-row .tree > button:first-child', { hasText: new RegExp(`^${name}$`) }) })
  const fold = async (name, open) => {
    const toggle = node(name).locator('.repo-toggle').first()
    if ((await toggle.getAttribute('aria-expanded')) !== String(open)) await toggle.click()
  }
  await fold('beta', true)
  const beta = node('beta')
  await beta.locator('.tree', { hasText: 'side' }).first().waitFor()
  assert.equal(await beta.getAttribute('data-live'), null)
  await chosen('delta').first().waitFor()
  // Local branches and remotes are separate sections; the remote branches sit under their remote. The only worktree is
  // the repository itself, so that section is left out.
  assert.deepEqual(
    await beta.locator('.group-wrap.sub > details > summary').evaluateAll((list) => list.map((s) => s.firstChild.nextSibling?.textContent ?? s.textContent).map((t) => t.replace(/\d+$/, '').trim())),
    ['本地分支', '远程'],
  )
  await unfold(beta, '远程')
  await beta.locator('.remote-block .tree', { hasText: 'origin' }).first().waitFor()
  await beta.locator('.remote-block .nested .tree', { hasText: 'main' }).first().waitFor()
  await beta.locator('.tree', { hasText: 'side' }).first().dblclick()
  await chosen('beta').waitFor()
  await page.locator('.bar .branch').getByText('多个分支').waitFor()
  assert.equal(git(at('beta'), 'branch', '--show-current'), 'side')
  assert.equal(await node('beta').getAttribute('data-live'), 'true')
  // Folding a repository hides its sections and the choice stays when another repository opens.
  await fold('delta', false)
  assert.equal(await node('delta').locator('.repo-body').count(), 0)
  // A linked worktree with an entry of its own nests under its repository instead of listing beside it.
  git(at('alpha'), 'worktree', 'add', '-q', '-b', 'alpha-wt', join(projects, 'alpha-wt'))
  await fold('alpha', true)
  // Only the open repository is watched: an unfolded one is read again when the window gets the focus back, as it
  // does after running Git in a terminal.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const alphaWorktree = node('alpha').locator('.tree', { hasText: 'alpha-wt' }).first()
  await unfold(node('alpha'), '工作树')
  await alphaWorktree.waitFor()
  await alphaWorktree.dblclick()
  // Its row may sit in a folded section.
  await page.locator('.sidebar .tree.chosen', { hasText: 'alpha-wt' }).waitFor({ state: 'attached' })
  const repoNames = await page.locator('.sidebar .repo-row .tree > button:first-child > span').allTextContents()
  assert.equal(repoNames.includes('alpha-wt'), false, 'the worktree is a row of alpha, not of its own')
  assert.equal(await node('alpha').getAttribute('data-live'), 'true')
  await node('alpha').locator('.tree.chosen', { hasText: 'alpha-wt' }).waitFor()

  // One branch for the whole workspace. Those that have it switch, asking once about changes; those without it are
  // left as they are, and each can be given it or all of them at once.
  execFileSync('git', ['update-ref', '--stdin'], {
    cwd: at('delta'),
    env,
    input: Array.from({ length: 320 }, (_, i) => `delete refs/heads/many/b${String(i).padStart(3, '0')}\n`).join(''),
  })
  const on = () => ['alpha', 'beta', 'delta'].map((name) => git(at(name), 'branch', '--show-current'))
  const switchTo = async (name) => {
    await page.locator('.bar .branch').click()
    await page.getByRole('menuitem', { name }).click()
  }
  // A linked worktree on screen is worked on by itself: back to one of the workspace's own repositories.
  await node('delta').locator('.repo-row .tree > button:first-child').click()
  await page.locator('.bar .branch').getByText('多个分支').waitFor()
  git(at('alpha'), 'branch', 'release')
  git(at('delta'), 'branch', 'release')
  writeFileSync(join(at('delta'), 'readme.md'), 'unfinished\n')
  await page.keyboard.press('F5')
  const stashes = () => git(at('delta'), 'stash', 'list').split('\n').filter(Boolean).length
  const before = stashes()
  await switchTo(/^release（2\/3）/)
  const changes = page.getByRole('dialog', { name: '切换到 release' })
  await changes.getByText(/有 1 个仓库的改动还没提交/).waitFor()
  await button('储藏后切换', changes).click()
  const outcome = page.getByRole('dialog', { name: '切换到 release' }).filter({ hasText: '要创建吗' })
  await outcome.getByText('2 个仓库已切换到 release').waitFor()
  await outcome.getByText('从当前分支 side 创建').waitFor()
  assert.deepEqual(on(), ['release', 'side', 'release'])
  assert.equal(stashes(), before + 1)
  await page.screenshot({ path: '.test-output/workspace-switch.png' })
  await button('创建', outcome).click()
  await outcome.getByText('已创建并切换').waitFor()
  await button('完成', outcome).click()
  await outcome.waitFor({ state: 'detached' })
  assert.deepEqual(on(), ['release', 'release', 'release'])
  await page.locator('.bar .branch').getByText('release', { exact: true }).waitFor()

  // A branch a remote has is checked out from it and tracked; the rest are made from where they are.
  git(at('alpha'), 'branch', 'hotfix')
  git(at('alpha'), 'push', '-q', 'origin', 'hotfix')
  git(at('delta'), 'fetch', '-q', 'origin')
  await page.keyboard.press('F5')
  await switchTo(/^hotfix（1\/3）/)
  const rest = page.getByRole('dialog', { name: '切换到 hotfix' })
  await rest.getByText('从 origin/hotfix 检出并跟踪').waitFor()
  await rest.getByText('从当前分支 release 创建').waitFor()
  assert.deepEqual(on(), ['hotfix', 'release', 'release'])
  await button('全部创建（2）', rest).click()
  await rest.getByText('已创建并切换').nth(1).waitFor()
  await button('完成', rest).click()
  await rest.waitFor({ state: 'detached' })
  assert.deepEqual(on(), ['hotfix', 'hotfix', 'hotfix'])
  assert.equal(git(at('delta'), 'rev-parse', '--abbrev-ref', 'hotfix@{upstream}'), 'origin/hotfix')

  // Timed Fetch can cover every repository.
  await page.keyboard.press('Control+,')
  await page.getByRole('button', { name: '同步与通知' }).click()
  await page.getByRole('button', { name: /^自动 Fetch/ }).click()
  await page.getByRole('option', { name: '每 5 分钟' }).click()
  await button('所有仓库').click()
  await escape()
  // Preferences are written shortly after they change.
  await page.waitForFunction(() => window.nova.manage({ op: 'load' }).then((s) => s.prefs.fetchScope === 'all'))
  assert.deepEqual(errors, [])
  console.log('Multi-repository UI OK')
} catch (e) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: '.test-output/multi-failure.png' }).catch(() => {})
    console.error((await page.locator('body').innerText()).slice(0, 1200))
  }
  throw e
} finally {
  if (app) await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  rmSync(base, { recursive: true, force: true, maxRetries: 4 })
}
