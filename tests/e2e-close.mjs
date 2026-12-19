import { seedProfile } from './profile.mjs'
// End-to-end check of closing the window while Git writes run. A pre-commit hook keeps a commit
// running, so closing asks about it. Scenario 1: the app's own question, continuing, a second close,
// a reload with the question open, then quitting. Scenario 2: a page that stops answering, so the
// system dialog takes the question over.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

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

async function launch(s) {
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

await scenarioQuestion()
console.log('关闭窗口（写入中）e2e OK：应用的询问、继续等待、重复关闭、重载、退出')
await scenarioFrozen()
console.log('关闭窗口（页面无响应）e2e OK：系统对话框接管询问')
process.exit(0)
