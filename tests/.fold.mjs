import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { _electron as electron } from 'playwright'
import { closeApp, createSandbox } from './fixtures/big-repo.mjs'
import { seedProfile } from './profile.mjs'
const sb = createSandbox('nova-jump-'); const repo = join(sb.base, 'demo')
execFileSync('git', ['clone', '-q', '--no-hardlinks', '.', repo], { env: sb.env })
for (const f of execFileSync('git', ['diff', '--name-only'], { encoding: 'utf8' }).trim().split('\n')) copyFileSync(f, join(repo, f))
const [w, h] = (process.env.SIZE ?? '1430x720').split('x').map(Number)
seedProfile(sb.profile, { revision: 2, width: w, height: h, active: 'a', tabs: ['a'], repos: [{ id: 'a', name: 'nova-git-assistant', path: repo, star: false }], prefs: { theme: 'light', closeAction: 'quit', secondaryLang: 'en', middle: 320, ...JSON.parse(process.env.PREFS ?? '{}') } })
const app = await electron.launch({ args: [`--user-data-dir=${sb.profile}`, process.argv[2]], env: sb.env })
const page = await app.firstWindow(); page.setDefaultTimeout(9000)
await page.locator('.ws-line').first().waitFor(); await page.waitForTimeout(700)
const record = async (act, ms = 550) => {
  await page.evaluate((ms) => { window.rec = new Promise((done) => {
    const nodes = [], seen = {}
    const root = document.querySelector('.desk > .stage'), w = document.createTreeWalker(root, 4)
    while (w.nextNode()) { const n = w.currentNode, el = n.parentElement; if (!n.data.trim() || !el.checkVisibility({ visibilityProperty: true })) continue
      const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); if (!b.width || b.bottom < 0 || b.top > innerHeight) continue
      const path = [el, el.parentElement, el.parentElement.parentElement].map((e) => e.className?.split?.(' ')[0] || e.tagName.toLowerCase()).reverse().join('>')
      nodes.push([path, n.data.trim().slice(0, 18), r]) }
    const out = [], t0 = performance.now()
    const tick = () => { const left = document.querySelector('.desk > .stage').getBoundingClientRect().left
      out.push([performance.now() - t0, left, nodes.map(([, , r]) => { const b = r.getBoundingClientRect(); return [b.left, b.top] })])
      performance.now() - t0 < ms ? requestAnimationFrame(tick) : done({ names: nodes.map((n) => [n[0], n[1]]), out }) }
    requestAnimationFrame(tick) }) }, ms)
  await act(); return page.evaluate(() => window.rec)
}
const jumps = (name, { names, out }) => { const by = new Map()
  for (let i = 1; i < out.length; i++) out[i][2].forEach(([x, y], k) => { const [px, py] = out[i - 1][2][k]; const dx = x - px, own = dx - (out[i][1] - out[i - 1][1]), dy = y - py
    if ((Math.abs(own) > 2 && Math.abs(dx) > 2) || Math.abs(dy) > 2) { const e = by.get(names[k][0]) ?? { n: new Set(), max: 0, t: new Set(), eg: names[k][1], dy: 0 }; e.n.add(k); e.t.add(Math.round(out[i][0] / 10) * 10); if (Math.abs(dx) > Math.abs(e.max)) e.max = Math.round(dx); if (Math.abs(dy) > Math.abs(e.dy)) e.dy = Math.round(dy); by.set(names[k][0], e) } })
  console.log('##', name, names.length, 'texts,', by.size ? '' : 'none jump'); for (const [p, e] of by) console.log('   ', p, JSON.stringify(e.eg), 'x' + e.n.size, 'dx', e.max, 'dy', e.dy, 'at', [...e.t].slice(0, 4).join(',')) }
const fold = async (name) => { for (const way of ['close', 'open']) { jumps(name + ' / ' + way, await record(() => page.keyboard.press('Control+b'))); await page.waitForTimeout(120) } }
await fold('warm up'); await fold('work')
const toggle = async (n) => { await page.getByRole('button', { name: n }).first().click(); await page.waitForTimeout(400) }
await toggle(/自动换行/); await fold('work, wrapped'); await toggle(/自动换行/)
await toggle(/并排视图/); await fold('work, side by side'); await toggle(/并排视图/)
await page.keyboard.press('Control+2'); await page.getByTestId('history-row').nth(1).waitFor(); await page.getByTestId('history-row').nth(1).click(); await page.waitForTimeout(900); await fold('history')
await page.keyboard.press('Control+3'); await page.locator('.in-activity').waitFor(); await page.waitForTimeout(900); await fold('insights')
await closeApp(app); process.exit()
