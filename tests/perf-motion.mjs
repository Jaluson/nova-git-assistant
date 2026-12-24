// Frame rate of every kind of animation, in the real window. Run it alone: another window at work spoils the numbers.
//
//   node tests/perf-motion.mjs
//
// What a healthy frame takes is measured first, as displays differ. An animation passes when 95% of its frames come in
// time and at most one is lost. Results go to .test-output/perf-motion.json.
import { _electron as electron } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, createSandbox, repoRoot } from './fixtures/big-repo.mjs'
import { seedProfile } from './profile.mjs'

const sb = createSandbox('nova-motion-perf-')
const repos = ['alpha', 'beta'].map((name) => {
  const path = join(sb.base, name)
  mkdirSync(path)
  sb.git(path, 'init', '-q', '-b', 'main')
  for (let n = 0; n < 40; n++) {
    writeFileSync(join(path, `file-${n % 8}.ts`), `export const value = ${n}\n`.repeat(30))
    sb.git(path, 'add', '.')
    sb.git(path, 'commit', '-qm', `change ${n}`)
  }
  for (let n = 0; n < 24; n++) writeFileSync(join(path, `new-${n}.ts`), `export const value = ${n}\n`)
  return { id: name, name, path, star: false }
})
seedProfile(sb.profile, { revision: 2, width: 1440, height: 900, active: 'alpha', tabs: ['alpha', 'beta'], repos, prefs: { theme: 'light', closeAction: 'quit' } })
const ROUNDS = 6
const app = await electron.launch({ args: [`--user-data-dir=${sb.profile}`, '.'], env: sb.env, timeout: 30000 })
const report = { measuredAt: new Date().toISOString(), animations: {} }
let failed = 0
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  await page.locator('.ws-line').first().waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus())
  await page.waitForTimeout(800)
  /** Runs `act` and returns the time of every frame drawn during `ms` after it. */
  const frames = async (act, ms) => {
    await page.evaluate((ms) => {
      window.times = new Promise((done) => {
        const at = []
        const tick = (now) => {
          at.push(now)
          if (now - at[0] < ms) requestAnimationFrame(tick)
          else done(at)
        }
        requestAnimationFrame(tick)
      })
    }, ms)
    await act?.()
    const at = await page.evaluate(() => window.times)
    return at.slice(1).map((t, i) => t - at[i])
  }
  const sorted = (list) => [...list].sort((a, b) => a - b)
  const still = sorted(await frames(undefined, 1500))
  const frame = still[Math.floor(still.length / 2)]
  report.display = { fps: Math.round(1000 / frame), frame: Math.round(frame * 100) / 100, still95: Math.round(still[Math.floor(still.length * 0.95)] * 100) / 100 }
  console.log(`静止时 ${report.display.fps} fps，每帧 ${report.display.frame} ms，p95 ${report.display.still95} ms`)

  const key = (name) => () => page.keyboard.press(name)
  const click = (locator, options) => () => locator.click(options)
  const row = page.locator('.ws-change .ws-main').first()
  const kinds = [
    ['菜单', click(row, { button: 'right' }), key('Escape')],
    ['设置弹窗', key('Control+,'), key('Escape')],
    ['命令面板', key('Control+k'), key('Escape')],
    ['侧栏开合', key('Control+b'), key('Control+b')],
    ['视图标签', key('Control+2'), key('Control+1')],
    ['选中文件', click(page.locator('.ws-change .ws-main').nth(6)), click(row)],
    ['仓库切换', key('Control+Tab'), key('Control+Tab')],
    ['分组折叠', click(page.locator('.sidebar summary').first()), click(page.locator('.sidebar summary').first())],
  ]
  for (const [name, there, back] of kinds) {
    const all = []
    const lost = []
    for (let i = 0; i < ROUNDS; i++)
      for (const act of [there, back]) {
        const list = await frames(act, 420)
        all.push(...list)
        lost.push(list.reduce((sum, t) => sum + Math.max(0, Math.round(t / frame) - 1), 0))
        await page.waitForTimeout(60)
      }
    const p95 = sorted(all)[Math.floor(all.length * 0.95)]
    // The middle of the runs: a single one may be held up by something else on the computer.
    const typical = sorted(lost)[Math.floor(lost.length / 2)]
    const worst = Math.max(...all)
    const ok = p95 <= Math.max(frame * 1.12, frame + 0.75) && typical <= 1
    if (!ok) failed++
    report.animations[name] = { p95: Math.round(p95 * 100) / 100, lost, worst: Math.round(worst * 10) / 10 }
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}：p95 ${p95.toFixed(2)} ms，单次掉帧 ${typical}（各次 ${lost.join(' ')}），最长 ${worst.toFixed(1)} ms`)
  }
} finally {
  await closeApp(app)
  writeFileSync(join(repoRoot, '.test-output/perf-motion.json'), JSON.stringify(report, null, 2))
  sb.cleanup()
}
console.log(failed ? `${failed} 种动画没有达到要求` : '动画帧率 OK')
process.exit(failed ? 1 : 0)
