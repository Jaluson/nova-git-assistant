// Owner: T1. Performance baseline of the history on a large repository (docs/history-plan.md, section 7: first screen
// < 1.5 s, scrolling without dropped frames, searches that can be cancelled). It only records numbers: the ceilings it
// asserts are far above any healthy result, so a noisy machine does not fail the run.
//
//   node tests/perf-history.mjs                      100 000 commits (about 40 s to generate)
//   NOVA_PERF_COMMITS=20000 node tests/perf-history.mjs   a smaller run
//
// Results go to .test-output/perf-history.json and are printed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSandbox, buildBigRepo, launchApp, closeApp, failureShot, until, repoRoot, setSearchScope, visibleHashes } from './fixtures/big-repo.mjs'

const COMMITS = Number(process.env.NOVA_PERF_COMMITS ?? 100000)
const sb = createSandbox('nova-hist-perf-')
const report = { commits: COMMITS, platform: process.platform, node: process.version, measuredAt: new Date().toISOString() }
const round = (n) => Math.round(n * 10) / 10
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let app, page

/** Statistics of frame intervals (ms): the share over 33 ms is the share of dropped frames at 60 Hz. */
function stats(intervals) {
  if (!intervals.length) return { frames: 0 }
  const sorted = [...intervals].sort((a, b) => a - b)
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
  const total = intervals.reduce((a, b) => a + b, 0)
  return {
    frames: intervals.length,
    fps: round((intervals.length / total) * 1000),
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    p99: round(at(0.99)),
    max: round(sorted[sorted.length - 1]),
    over33: intervals.filter((i) => i > 33.4).length,
    over50: intervals.filter((i) => i > 50).length,
  }
}
/** Number of git.exe processes alive (a cancelled search must not leave its Git running). */
function gitProcesses() {
  try {
    const text = execFileSync('tasklist', ['/FI', 'IMAGENAME eq git.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    return text.split('\n').filter((l) => /git\.exe/i.test(l)).length
  } catch {
    return -1
  }
}
/** Scrolls the history list for `ms` with a steady step per frame and returns the frame intervals. */
const scrollRun = (ms, step) =>
  page.evaluate(
    ([duration, delta]) =>
      new Promise((resolve) => {
        const el = document.querySelector('[data-testid="history-row"]')?.closest('.ws-scroll')
        if (!el) return resolve([])
        const intervals = []
        let last = performance.now()
        const start = last
        let dir = 1
        const tick = (now) => {
          intervals.push(now - last)
          last = now
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) dir = -1
          if (el.scrollTop <= 0) dir = 1
          el.scrollTop += dir * delta
          if (now - start < duration) requestAnimationFrame(tick)
          else resolve(intervals)
        }
        requestAnimationFrame(tick)
      }),
    [ms, step],
  )

try {
  const big = buildBigRepo(sb, join(sb.base, 'big'), { commits: COMMITS })
  report.generated = { commits: big.commits, tags: big.tags.length, branches: big.branches.length }
  ;({ app, page } = await launchApp(sb, big.dir, { openHistory: false, timeout: 60000 }))
  await page.getByText('工作区干净').first().waitFor({ timeout: 60000 })

  // ---- first screen: Ctrl+2 until the first rows are in the DOM ------------------------------------------------------
  const timing = page.evaluate(
    () =>
      new Promise((resolve) => {
        const t0 = performance.now()
        const check = () => {
          if (document.querySelector('[data-testid="history-row"]')) {
            // After the next paint, not just in the DOM.
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)))
          } else requestAnimationFrame(check)
        }
        check()
      }),
  )
  await page.keyboard.press('Control+2')
  report.firstScreenMs = round(await timing)
  report.firstScreenTargetMet = report.firstScreenMs < 1500
  report.rowsOnFirstScreen = await page.getByTestId('history-row').count()
  console.log(`首屏：${report.firstScreenMs} ms（目标 < 1500 ms），${report.rowsOnFirstScreen} 行`)

  // Switching away and back (warm).
  await page.keyboard.press('Control+1')
  await page.getByTestId('history-row').first().waitFor({ state: 'hidden' })
  const warm = Date.now()
  await page.keyboard.press('Control+2')
  await page.getByTestId('history-row').first().waitFor()
  report.warmSwitchMs = Date.now() - warm

  // ---- paging: load more commits until about 1500 are in the list ----------------------------------------------------
  const pageTimes = []
  for (let i = 0; i < 29; i++) {
    const more = page.getByRole('button', { name: '加载更多提交', exact: true })
    if (!(await more.isVisible().catch(() => false))) break
    const t = Date.now()
    await more.click()
    await page.locator('.ws-more, .ws-end').first().waitFor()
    pageTimes.push(Date.now() - t)
  }
  report.pageLoadMs = { pages: pageTimes.length, mean: round(pageTimes.reduce((a, b) => a + b, 0) / Math.max(1, pageTimes.length)), max: Math.max(0, ...pageTimes) }
  report.windowedRows = await page.getByTestId('history-row').count()
  console.log('翻页：', JSON.stringify(report.pageLoadMs), '窗口内行数', report.windowedRows)

  // ---- scrolling: programmatic steady scroll and mouse-wheel scroll ---------------------------------------------------
  await page.mouse.move(400, 400)
  await sleep(500)
  report.scroll = { programmatic: stats(await scrollRun(4000, 48)) }
  await page.evaluate(() => {
    window.__wheel = []
    let last = performance.now()
    const tick = (now) => {
      window.__wheel.push(now - last)
      last = now
      if (window.__wheelOn) requestAnimationFrame(tick)
    }
    window.__wheelOn = true
    requestAnimationFrame(tick)
  })
  for (let i = 0; i < 60; i++) {
    await page.mouse.wheel(0, i < 30 ? 360 : -360)
    await sleep(16)
  }
  report.scroll.wheel = stats(await page.evaluate(() => ((window.__wheelOn = false), window.__wheel)))
  report.scroll.targetMet = report.scroll.programmatic.over50 === 0
  console.log('滚动：', JSON.stringify(report.scroll))

  // ---- search: message, hash, code (-S) and cancel -------------------------------------------------------------------
  await page.evaluate(() => document.querySelector('[data-testid="history-row"]')?.closest('.ws-scroll')?.scrollTo(0, 0))
  const box = page.getByTestId('history-search')
  report.search = {}
  const reset = async () => {
    await box.fill('')
    await until(async () => (await visibleHashes(page)).length >= 20, '清空搜索后列表恢复', 60000)
  }
  // The first row has to show the needle (otherwise the old unfiltered rows would stop the clock too early).
  const rowHas = (text) => page.waitForFunction((t) => document.querySelector('[data-testid="history-row"]')?.textContent?.includes(t), text, { timeout: 120000 })
  let t = Date.now()
  await box.fill(big.needle)
  await rowHas(big.needle)
  report.search.messageFirstRowMs = Date.now() - t
  await reset()

  t = Date.now()
  await box.fill(big.head.slice(0, 12))
  await page.waitForFunction((h) => document.querySelectorAll('[data-testid="history-row"]').length === 1 && document.querySelector('[data-testid="history-row"]').getAttribute('data-hash').startsWith(h), big.head.slice(0, 7), { timeout: 120000 })
  report.search.hashMs = Date.now() - t
  await reset()

  // Code search over the whole history: slow on purpose. Cancelled after 300 ms by clearing the box.
  await setSearchScope(page, /代码|内容/)
  const before = gitProcesses()
  await box.fill('module 5 revision')
  await sleep(300)
  const cancelAt = Date.now()
  await box.fill('')
  await until(async () => (await visibleHashes(page)).length >= 20, '取消后列表恢复', 60000)
  report.search.cancelRecoveryMs = Date.now() - cancelAt
  await sleep(1500)
  report.search.gitProcessesBefore = before
  report.search.gitProcessesAfterCancel = gitProcesses()
  // An older, slower request must not overwrite a newer one: the code search is replaced by a message search.
  await box.fill('module 7 revision')
  await sleep(100)
  await setSearchScope(page, /提交信息|信息|说明/)
  await box.fill(big.needle)
  await rowHas(big.needle)
  await sleep(2000)
  report.search.staleOverwrites = !(await page.getByTestId('history-row').first().textContent()).includes(big.needle)
  await reset()
  console.log('搜索：', JSON.stringify(report.search))

  // ---- loose ceilings (a healthy run is far below them) ----------------------------------------------------------------
  assert.ok(report.firstScreenMs < 20000, `首屏 ${report.firstScreenMs} ms 太慢`)
  assert.ok(report.search.messageFirstRowMs < 120000, '提交信息搜索超过 120 秒')
  assert.ok(report.search.cancelRecoveryMs < 30000, '取消搜索后超过 30 秒才恢复')
  assert.equal(report.search.staleOverwrites, false, '旧的搜索结果覆盖了新的')
} catch (e) {
  report.error = e.stack ?? String(e)
  console.error(e)
  process.exitCode = 1
  await failureShot(page, 'perf-history')
} finally {
  await closeApp(app)
  writeFileSync(join(repoRoot, '.test-output', 'perf-history.json'), JSON.stringify(report, null, 2))
  console.log('\n' + JSON.stringify(report, null, 2))
  sb.cleanup()
}
