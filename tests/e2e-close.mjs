import { seedProfile } from './profile.mjs'
// End-to-end check of closing the window while Git writes run. A pre-commit hook keeps a commit
// running, so closing asks about it. Scenario 1: the app's own question, continuing, a second close,
// a reload with the question open, then quitting. Scenario 2: a page that stops answering, so the
// system dialog takes the question over. Scenario 3: what closing means (tray, remembered, quit) and coming back.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

/** Outside Electron its package is the path of the program. */
const program = createRequire(import.meta.url)('electron')
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^GIT_|^ELECTRON_RUN_AS_NODE/i.test(key)),
)

/** Each scenario gets its own user directory, profile and repository, all in the system temp folder. */
function setup(name) {
  const base = mkdtempSync(join(tmpdir(), `nova-close-${name}-`))
  const repo = join(base, 'work')
  const profile = join(base, 'profile')
  const config = join(base, 'config')
  const scoped = {
    ...env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: config,
    GIT_CEILING_DIRECTORIES: base,
  }
  writeFileSync(config, '[init]\n defaultBranch=main\n[user]\n name=Developer\n email=test@example.invalid\n')
  mkdirSync(profile)
  seedProfile(profile)
  mkdirSync(repo)
  const git = (...args) => execFileSync('git', args, { cwd: repo, env: scoped, encoding: 'utf8' }).trim()
  git('init', '-q')
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  git('add', '.')
  git('commit', '-qm', 'initial')
  // The hook runs in the working tree, so ../hook-started is in the scenario's base folder.
  writeFileSync(join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\ntouch ../hook-started\nsleep 60\n')
  writeFileSync(join(repo, 'new.txt'), 'two\n')
  return { base, repo, profile, scoped, git, started: join(base, 'hook-started') }
}

/** Ends a process and its children (Windows: taskkill /T), for an app that would not close. */
function killTree(pid) {
  if (!pid) return
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // Already gone.
  }
}

/** Resolves when the app has exited; rejects if it has not within the limit. */
function exitOf(app) {
  const exited = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('应用没有退出')), 60000)
    app.once('close', () => {
      clearTimeout(timer)
      resolve()
    })
  })
  exited.catch(() => {})
  return exited
}

async function until(check, what, ms = 45000) {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`等待超时：${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** `closing`: the "when the window closes" setting; the writes' own question comes after it, so most runs set it to quit. */
async function launch(s, closing = 'quit') {
  const app = await electron.launch({
    args: [`--user-data-dir=${s.profile}`, '.'],
    env: s.scoped,
    timeout: 18000,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, s.repo)
  await page.getByRole('button', { name: /打开仓库/ }).first().click()
  await page.waitForFunction(() =>
    window.nova.manage({ op: 'load' }).then((st) => st.repos.length === 1 && Boolean(st.active)),
  )
  await page.evaluate((closeAction) => window.nova.manage({ op: 'prefs', prefs: { closeAction } }), closing)
  return { app, page }
}

/** Stages the file, then starts a commit without waiting for it: the hook keeps it running. */
async function startCommit(page) {
  const id = (await page.evaluate(() => window.nova.manage({ op: 'load' }))).active
  await page.evaluate(async (repoId) => {
    await window.nova.run(repoId, { op: 'stage', files: ['new.txt'] })
  }, id)
  // The outcome is checked through the commit count, so only a rejection is logged here.
  await page.evaluate((repoId) => {
    window.nova
      .run(repoId, { op: 'commit', message: 'slow commit' })
      .catch((e) => console.error('commit ended:', String(e)))
  }, id)
}

async function scenarioQuestion() {
  const s = setup('question')
  const { app, page } = await launch(s)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  // A question that falls back to the system dialog is recorded and declined, so it cannot hang the run.
  await app.evaluate(({ dialog }) => {
    globalThis.systemAsked = []
    dialog.showMessageBox = async (_win, options) => {
      globalThis.systemAsked.push(options.message)
      return { response: 0 }
    }
  })
  let quit = false
  try {
    await startCommit(page)
    await until(() => existsSync(s.started), 'the hook to start')
    const ask = page.getByRole('dialog', { name: '请确认' })
    const close = () => page.evaluate(() => window.nova.windowControl('close'))

    // Closing while the commit runs asks in the app's own dialog; 继续等待 keeps the window open.
    await close()
    await ask.getByText('仍有 Git 操作在进行').waitFor()
    await ask.getByRole('button', { name: '继续等待', exact: true }).click()
    await ask.waitFor({ state: 'detached' })
    assert.equal(page.isClosed(), false)

    // A second close while the question is open waits for it instead of stacking another.
    await close()
    await ask.getByText('仍有 Git 操作在进行').waitFor()
    await close()
    assert.equal(await page.getByRole('dialog', { name: '请确认' }).count(), 1)

    // Reloading cancels the open question: the window stays, and the page comes back and asks again.
    await page.reload()
    await page.waitForFunction(() => Boolean(window.nova))
    await page.locator('.sidebar .tree > button').first().waitFor()
    await ask.waitFor({ state: 'detached' })
    await close()
    await ask.getByText('仍有 Git 操作在进行').waitFor()
    assert.deepEqual(await app.evaluate(() => globalThis.systemAsked), [])

    // Quitting cancels the commit and closes the window for real.
    const exited = exitOf(app)
    await ask.getByRole('button', { name: '取消任务并退出', exact: true }).click()
    await exited
    quit = true
    assert.equal(s.git('rev-list', '--count', 'HEAD'), '1')
    assert.deepEqual(errors, [])
  } finally {
    if (!quit) killTree(app.process().pid)
    rmSync(s.base, { recursive: true, force: true, maxRetries: 4 })
  }
}

async function scenarioFrozen() {
  const s = setup('frozen')
  const { app, page } = await launch(s)
  let quit = false
  try {
    await startCommit(page)
    await until(() => existsSync(s.started), 'the hook to start')
    // The system dialog stands in for the question here; it answers 确认.
    await app.evaluate(({ dialog }) => {
      globalThis.systemAsked = []
      dialog.showMessageBox = async (_win, options) => {
        globalThis.systemAsked.push(options.message)
        return { response: 1 }
      }
    })
    // The page stops answering: its main loop never returns.
    page.evaluate(() => {
      for (;;) Date.now()
    }).catch(() => {})
    const exited = exitOf(app)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await until(
      () => app.evaluate(() => globalThis.systemAsked.length > 0),
      'the system dialog to take the question over',
    )
    assert.deepEqual(await app.evaluate(() => globalThis.systemAsked), ['仍有 Git 操作在进行'])
    await exited
    quit = true
    assert.equal(s.git('rev-list', '--count', 'HEAD'), '1')
  } finally {
    if (!quit) killTree(app.process().pid)
    rmSync(s.base, { recursive: true, force: true, maxRetries: 4 })
  }
}

/** The window goes to the tray or quits as asked, the answer can be kept, and a second start brings the window back. */
async function scenarioTray() {
  const s = setup('tray')
  const { app, page } = await launch(s, 'ask')
  let quit = false
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
  const close = () => page.evaluate(() => window.nova.windowControl('close'))
  const setting = () => page.evaluate(() => window.nova.manage({ op: 'load' }).then((st) => st.prefs.closeAction))
  const tasks = () =>
    page.evaluate(() => new Promise((done) => {
      const off = window.nova.onTasks((list) => {
        done(list)
        setTimeout(off)
      })
    }))
  // Starting the app again while it runs: the second process hands over to the first and ends.
  const again = () => execFileSync(program, [`--user-data-dir=${s.profile}`, '.'], { env: s.scoped, timeout: 20000, stdio: 'ignore' })
  try {
    const ask = page.getByRole('dialog', { name: '请确认' })
    const question = ask.getByText('关闭窗口后要继续在后台运行吗？')

    // Cancelling leaves everything as it was.
    await close()
    await question.waitFor()
    await ask.getByRole('button', { name: '取消', exact: true }).click()
    await ask.waitFor({ state: 'detached' })
    assert.equal(await visible(), true)

    // Into the tray, once: a running commit goes on, and the next close asks again.
    await startCommit(page)
    await until(() => existsSync(s.started), 'the hook to start')
    await close()
    await question.waitFor()
    await ask.getByRole('button', { name: '收到托盘', exact: true }).click()
    await until(async () => !(await visible()), 'the window to hide')
    assert.equal(await setting(), 'ask')
    assert.ok((await tasks()).length > 0, 'the commit still runs')

    // Quitting from the tray with a write running shows the window, because it has to ask.
    await app.evaluate(({ app }) => app.quit())
    await ask.getByText('仍有 Git 操作在进行').waitFor()
    assert.equal(await visible(), true)
    await ask.getByRole('button', { name: '继续等待', exact: true }).click()
    await ask.waitFor({ state: 'detached' })

    // Remembered: no question the next time. That quit was called off, so closing means the tray again.
    await close()
    await question.waitFor()
    await ask.getByRole('checkbox').check()
    await ask.getByRole('button', { name: '收到托盘', exact: true }).click()
    await until(async () => !(await visible()), 'the window to hide')
    assert.equal(await setting(), 'tray')
    again()
    await until(visible, 'the second start to bring the window back')
    await close()
    await until(async () => !(await visible()), 'the window to hide without asking')
    assert.equal(await ask.count(), 0)

    // The other answer quits, and is kept too.
    again()
    await until(visible, 'the window to come back')
    await page.evaluate(() => window.nova.manage({ op: 'prefs', prefs: { closeAction: 'ask' } }))
    await close()
    await question.waitFor()
    await ask.getByRole('checkbox').check()
    await ask.getByRole('button', { name: '退出应用', exact: true }).click()
    // The commit still runs, so its own question follows.
    await ask.getByText('仍有 Git 操作在进行').waitFor()
    const exited = exitOf(app)
    await ask.getByRole('button', { name: '取消任务并退出', exact: true }).click()
    await exited
    quit = true
    assert.equal(JSON.parse(readFileSync(join(s.profile, 'nova.json'), 'utf8')).prefs.closeAction, 'quit')
  } finally {
    if (!quit) killTree(app.process().pid)
    rmSync(s.base, { recursive: true, force: true, maxRetries: 4 })
  }
}

const scenarios = {
  tray: [scenarioTray, '关闭窗口（托盘）e2e OK：取消、收到托盘、任务继续、记住选择、重复启动唤回、退出'],
  question: [scenarioQuestion, '关闭窗口（写入中）e2e OK：应用的询问、继续等待、重复关闭、重载、退出'],
  frozen: [scenarioFrozen, '关闭窗口（页面无响应）e2e OK：系统对话框接管询问'],
}
// Every scenario has its own profile and repository, so they run side by side.
await Promise.all(
  Object.values(scenarios).map(async ([run, message]) => {
    await run()
    console.log(message)
  }),
)
process.exit(0)
