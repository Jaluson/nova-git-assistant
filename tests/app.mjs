// Runs one end-to-end scenario on a small repository of its own, on top of the harness the history scripts use.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import assert from 'node:assert/strict'
import { closeApp, createSandbox, failureShot, launchApp, until } from './fixtures/big-repo.mjs'

export { until }

/** Runs `scenario` in a fresh app. `prepare` fills the repository first. A leftover process or folder fails the run. */
export async function withApp(name, prepare, scenario) {
  const sandbox = createSandbox(`nova-${name}-`)
  const { base, env } = sandbox
  const repo = join(base, 'work')
  mkdirSync(repo)
  const git = (...args) => sandbox.git(repo, ...args)
  const put = (path, text) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
  const get = (path) => (existsSync(join(repo, path)) ? readFileSync(join(repo, path), 'utf8') : undefined)
  const commit = (message, files = {}) => {
    for (const [path, text] of Object.entries(files)) put(path, text)
    git('add', '-A')
    git('commit', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  const tools = { base, repo, env, git, put, get, commit }
  let app, page
  let errors = []
  try {
    git('config', '--global', 'core.autocrlf', 'false')
    git('init', '-q')
    await prepare(tools)
    ;({ app, page, errors } = await launchApp(sandbox, repo, { openHistory: false, timeout: 9000 }))
    await page.locator('.ws-root').waitFor()
    const shot = async (file) => {
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))))
      await page.screenshot({ path: `.test-output/${file}.png` })
    }
    /** Answers the app's own confirmation, checking what it says. */
    const confirm = async (text) => {
      const ask = page.getByRole('dialog', { name: '请确认' })
      await ask.getByText(text).first().waitFor()
      const said = await ask.innerText()
      await ask.getByRole('button', { name: '确认' }).click()
      await ask.waitFor({ state: 'detached' })
      return said
    }
    await scenario({ ...tools, app, page, shot, confirm })
    // The app asks before closing while Git runs, so its last command has to end first.
    await page.evaluate(
      () =>
        new Promise((done) => {
          const stop = window.nova.onTasks((tasks) => {
            if (tasks.length) return
            setTimeout(() => stop())
            done()
          })
        }),
    )
    assert.deepEqual(errors, [])
    console.log(`${name} UI OK`)
  } catch (e) {
    process.exitCode = 1
    await failureShot(page, name)
    console.error(e, errors)
  } finally {
    await closeApp(app)
    sandbox.cleanup()
  }
}
