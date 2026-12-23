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
const record = async (act, ms = 700) => {
  await page.evaluate((ms) => { window.rec = new Promise((done) => {
    const out = [], t0 = performance.now()
    const tick = () => {
      const sheet = document.querySelector('.ws-sheet'), f = {}, n = {}
      for (const el of sheet?.querySelectorAll('.ws-bar *, .ws-hunk *, .ws-hunk-head *, .ws-gap *, .ws-line, .ws-line code') ?? []) {
        if (![...el.childNodes].some((c) => c.nodeType === 3 && c.data.trim())) continue
        const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect(); if (!r.width) continue
        const k0 = el.className + '|' + el.textContent.slice(0, 22); n[k0] = (n[k0] ?? 0) + 1
        f[k0 + '#' + n[k0]] = [+r.left.toFixed(1), +r.top.toFixed(1), +el.getBoundingClientRect().width.toFixed(1)]
      }
      out.push([+(performance.now() - t0).toFixed(1), f, sheet ? +sheet.getBoundingClientRect().left.toFixed(1) : 0])
      performance.now() - t0 < ms ? requestAnimationFrame(tick) : done(out)
    }; requestAnimationFrame(tick) }) }, ms)
  await act(); return page.evaluate(() => window.rec)
}
const report = (name, frames) => {
  console.log('##', name, frames.length, 'frames; sheet left', frames.filter((_, i) => i % 8 === 0).map((f) => f[2]).join(' '))
  const found = new Map()
  for (let i = 1; i < frames.length; i++) { const [t, f, left] = frames[i], [, p, pl] = frames[i - 1]
    for (const k in f) if (p[k]) { const dx = f[k][0] - p[k][0], dy = f[k][1] - p[k][1], own = dx - (left - pl)
      if (Math.abs(own) > 1.5 || Math.abs(dy) > 1) { const e = found.get(k) ?? []; e.push(`${t.toFixed(0)}ms x${own.toFixed(0)}${Math.abs(dy) > 1 ? ' y' + dy.toFixed(0) : ''}`); found.set(k, e) } } }
  for (const [k, e] of [...found].slice(0, 24)) console.log('  ', k, '->', e.slice(0, 5).join(', '), e.length > 5 ? `(${e.length})` : '')
}
await record(() => {}, 100)
for (const name of ['close', 'open', 'close', 'open']) { report('sidebar ' + name, await record(() => page.keyboard.press('Control+b'))); await page.waitForTimeout(200) }
const file = (n) => page.locator('.ws-change .ws-main').nth(n)
for (const n of [1, 2, 0]) { const fr = await record(() => file(n).click(), 500); const shots = []; let last = ''
  for (const [t, f] of fr) { const s = Object.entries(f).slice(0, 7).map(([k, v]) => k.split('|')[1].slice(0, 16) + '@' + v[0] + ',' + v[1]).join(' ; ') + ' n=' + Object.keys(f).length; if (s !== last) shots.push(t + ': ' + s); last = s }
  console.log('## file', n); console.log(shots.slice(0, 8).join('\n')) }
await page.screenshot({ path: process.argv[3] + '/jump.png' })
await closeApp(app); process.exit()
