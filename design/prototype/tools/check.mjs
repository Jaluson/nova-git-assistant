// Drives the prototype: works through each action, takes pictures, and times the frames of each animation.
// node tools/check.mjs <folder for pictures> <folder for the browser profile> [shots|fps]
import { _electron } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = join(dirname(fileURLToPath(import.meta.url)), '..')
const [out, data, only, one] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const app = await _electron.launch({ args: [join(here, 'main.cjs')], env: { ...process.env, NOVA_PROTO_DATA: data } })
const page = await app.firstWindow()
page.setDefaultTimeout(4000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
const wait = (ms) => page.waitForTimeout(ms)
const shot = (n) => page.screenshot({ path: join(out, n + '.png'), scale: 'device' })
const key = (k) => () => page.keyboard.press(k)

async function fresh() {
  await page.evaluate(() => { localStorage.clear(); location.reload() })
  await wait(300)
  await page.waitForSelector('body[data-ready]', { timeout: 5000 })
  await page.mouse.move(700, 880)
  await wait(900)
}

async function shots() {
  await shot('01-work')
  await page.click('[data-file="README.md"]', { button: 'right' })
  await wait(700)
  await page.keyboard.press('ArrowDown')
  await wait(400)
  await shot('02-menu')
  await page.keyboard.press('Escape')
  await wait(300)
  await page.click('[data-move="session.ts"]')
  await wait(600)
  await shot('03-staged')
  await page.click('.view[data-view=history]')
  await wait(700)
  await shot('04-history')
  await page.keyboard.press('Control+k')
  await wait(700)
  await shot('05-palette')
  await page.keyboard.press('Escape')
  await wait(300)
  await page.keyboard.press('Control+1')
  await wait(500)
  await page.click('#stash')
  await wait(700)
  await shot('06-dialog')
  await page.keyboard.press('Escape')
  await wait(300)
  await page.fill('#msg', '打开的仓库改用标签页')
  await page.click('[data-all="0"]')
  await wait(500)
  await page.click('#commit')
  await wait(1300)
  await shot('07-clean')
  await page.click('[data-go=history]')
  await wait(1300)
  await shot('08-landed')
  await page.keyboard.press('Control+b')
  await wait(600)
  await shot('09-folded')
  await page.keyboard.press('Control+b')
  await wait(600)
  for (const [bg, view] of [['lake', 'history'], ['leaves', 'changes']]) {
    await page.click('#look')
    await page.click(`[data-pic=${bg}]`)
    await wait(500)
    if (bg === 'lake') await shot('10-look')
    await page.keyboard.press('Escape')
    await wait(300)
    await page.click(`.view[data-view=${view}]`)
    await wait(600)
    await shot('11-' + bg)
  }
  for (let i = 0; i < 3; i++) { await page.keyboard.press('Control+w'); await wait(350) }
  await wait(900)
  await shot('12-welcome')
}

/** Every piece of text against the worst pixels behind it. */
async function contrast() {
  for (const pic of one ? [one] : ['mountains', 'lake', 'leaves']) for (const clear of [50, 100]) for (const view of ['changes', 'history', 'palette']) {
    await page.evaluate(([pic, clear]) => { localStorage.look = JSON.stringify({ pic, clear, slow: false, fps: false, follow: false }); location.reload() }, [pic, clear])
    await wait(150)
    await page.waitForSelector('body[data-ready]', { timeout: 5000 })
    if (view !== 'changes') await page.keyboard.press(view === 'history' ? 'Control+2' : 'Control+k')
    await wait(650)
    const items = await page.evaluate(() => {
      const seen = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), top = document.querySelector('.pal')
      for (let n; (n = w.nextNode());) {
        const p = n.parentElement
        if (!n.data.trim() || (top && !top.contains(p)) || /SCRIPT|STYLE/.test(p.tagName) || p.closest('.primary, #toasts')) continue
        const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(), box = p.closest('.scroll, .hist, .detail')?.getBoundingClientRect()
        if (b.width < 2 || b.bottom > innerHeight || (box && (b.bottom > box.bottom || b.top < box.top))) continue
        seen.push({ t: n.data.trim().slice(0, 18), c: getComputedStyle(p).color, b: [b.left, b.top, b.width, b.height] })
      }
      const s = document.createElement('style'); s.textContent = '*{color:transparent!important;caret-color:transparent!important}::placeholder{color:transparent!important}svg{visibility:hidden}'; document.head.append(s)
      return seen
    })
    const png = (await page.screenshot({ scale: 'css' })).toString('base64')
    const worst = await page.evaluate(async ([png, items]) => {
      const i = new Image(); i.src = 'data:image/png;base64,' + png; await i.decode()
      const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0)
      const lum = (r, g, b) => { const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      return items.map((o) => {
        const d = x.getImageData(...o.b.map(Math.round)).data, l = []
        for (let k = 0; k < d.length; k += 4) l.push(lum(d[k], d[k + 1], d[k + 2]))
        l.sort((a, b) => a - b)
        const [r, g, b] = o.c.match(/[\d.]+/g).map(Number), ink = lum(r, g, b)
        return { t: o.t, k: (l[Math.floor(l.length * 0.02)] + 0.05) / (ink + 0.05) }
      }).sort((a, b) => a.k - b.k)
    }, [png, items])
    console.log(pic, clear, view.padEnd(8), `${worst.length} texts, under 4.5: ${worst.filter((o) => o.k < 4.5).length}  lowest:`, worst.slice(0, 4).map((o) => `${o.t} ${o.k.toFixed(2)}`).join(' | '))
  }
}

async function acts() {
  const ok = (name, yes, more = '') => console.log(yes ? 'ok  ' : 'FAIL', name, more)
  const names = () => page.$$eval('.page:not([inert]) .hrow .msg .cut', (l) => l.slice(0, 4).map((x) => x.textContent))
  const settle = (ms = 700) => wait(ms)
  await page.hover('#find'); await wait(650); ok('hint', await page.locator('.tip:not([data-gone])').count() === 1); await shot('a1-hint')
  // cut short
  await page.keyboard.press('Control+b'); await wait(70); await shot('a2-fold-mid'); await page.keyboard.press('Control+b'); await wait(60); await page.keyboard.press('Control+b'); await settle()
  ok('fold cut short', await page.$eval('.work', (w) => w.dataset.side === 'off' && !w.querySelector('.side').style.cssText)); await page.keyboard.press('Control+b'); await wait(90); await shot('a3-unfold-mid'); await settle()
  await page.click('#branch'); await wait(60); await shot('a4-menu-mid'); await page.keyboard.press('Escape'); await wait(40); await page.click('#branch'); await settle()
  ok('one menu after a quick reopen', await page.locator('.menu').count() === 1); await page.keyboard.press('Escape'); await settle()
  ok('menu gone, focus back', await page.evaluate(() => !document.querySelector('.menu') && document.activeElement.id === 'branch'))
  for (let i = 0; i < 9; i++) await page.keyboard.press('Control+Tab')
  await settle(); ok('nine quick tab changes', await page.evaluate(() => document.querySelectorAll('.page').length === 1 && document.querySelector('.tab[aria-selected=true] b').textContent === 'nova-git'))
  // commit and undo
  await page.fill('#msg', '试一次撤销'); await page.keyboard.press('Control+Enter'); await settle(900); ok('committed', await page.locator('.empty').count() === 1); await shot('a5-toast')
  await page.click('.toast .act'); await settle(); ok('undone, text kept', await page.inputValue('#msg') === '试一次撤销' && await page.locator('[data-file]').count() === 3)
  // drag
  await page.keyboard.press('Control+2'); await settle(); const before = await names(), row = page.locator('.hrow').nth(0), b = await row.boundingBox()
  await page.mouse.move(b.x + 200, b.y + 12); await page.mouse.down(); await page.mouse.move(b.x + 220, b.y + 30, { steps: 4 }); await page.mouse.move(b.x + 230, b.y + 62, { steps: 8 }); await wait(260); await shot('a6-drag'); await page.mouse.up(); await wait(120); await shot('a7-drop'); await settle()
  const after = await names(); ok('reordered', after[0] === before[1] && after[2] === before[0], after.join(' / '))
  const at = await page.locator('.row[data-ref="feature/tabs"]').boundingBox(); await page.mouse.move(b.x + 200, b.y + 12); await page.mouse.down(); await page.mouse.move(at.x + 60, at.y + 14, { steps: 10 }); await wait(200); await shot('a8-pick'); await page.mouse.up(); await settle()
  ok('dropped on a branch', await page.locator('.dlg').count() === 1); await page.keyboard.press('Escape'); await settle()
  await page.keyboard.press('Control+w'); await settle(); await page.keyboard.press('Control+Shift+T'); await settle(); ok('tab closed and brought back', await page.locator('.tab').count() === 3)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600)); await wait(500); await shot('a9-small'); await page.keyboard.press('Control+1'); await settle(); await shot('b1-small')
  ok('no sideways scroll', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.tools')].every((t) => t.scrollWidth <= t.clientWidth + 1)))
  await page.click('#look'); await page.click('[data-pic=desktop]'); await settle(); const hole = await app.evaluate(async ({ BrowserWindow }) => { const i = await BrowserWindow.getAllWindows()[0].webContents.capturePage(); const d = i.toBitmap(), s = i.getSize(); return d[(Math.floor(s.height / 2) * s.width + 4) * 4 + 3] }); ok('desktop shows through', hole < 255, 'alpha ' + hole)
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.keyboard.press('Escape'); await wait(300); await page.keyboard.press('Control+b'); await wait(30)
  ok('reduced motion moves nothing', await page.evaluate(() => document.getAnimations().every((a) => !a.effect.getKeyframes().some((k) => k.transform && !/none|translateX\(0px\)/.test(k.transform)))))
}

async function time(name, act, ms = 700) {
  await page.evaluate((ms) => {
    window.__f = new Promise((r) => {
      const t = [], s = performance.now()
      const k = (x) => { t.push(x); if (x - s < ms) requestAnimationFrame(k); else r(t) }
      requestAnimationFrame(k)
    })
  }, ms)
  await act()
  const t = await page.evaluate(() => window.__f)
  const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b)
  const mid = d[d.length >> 1]
  console.log(name.padEnd(12), `${(1000 / mid).toFixed(0)} fps  p95 ${d[Math.floor(d.length * 0.95)].toFixed(1)}  max ${d.at(-1).toFixed(1)}  late ${d.filter((x) => x > mid * 1.5).length}/${d.length}`)
}

async function fps() {
  for (let round = 1; round < 3; round++) {
    console.log('round', round)
    await time('idle', async () => {})
    await time('view', key('Control+2'))
    await time('view back', key('Control+1'))
    await time('tab', key('Control+Tab'))
    await time('tab back', key('Control+Shift+Tab'))
    await time('fold', key('Control+b'))
    await time('unfold', key('Control+b'))
    await time('palette', key('Control+k'))
    await time('palette out', key('Escape'))
    await time('menu', () => page.click('#branch'))
    await time('menu out', key('Escape'))
    await time('dialog', () => page.click('#stash'))
    await time('dialog out', key('Escape'))
    await time('stage', () => page.click('[data-all="0"]'))
    await time('unstage', () => page.click('[data-all="1"]'))
    await time('mash', async () => { for (let i = 0; i < 6; i++) await page.keyboard.press(i % 2 ? 'Control+1' : 'Control+2') }, 1000)
  }
}

try {
  await page.waitForSelector('body[data-ready]', { timeout: 5000 })
  await fresh()
  if (!only || only === 'shots') await shots()
  if (!only || only === 'contrast') await contrast()
  if (!only || only === 'acts') { await fresh(); await acts() }
  if (!only || only === 'fps') { await fresh(); await fps() }
} catch (e) {
  console.log('stopped:', e.message.split('\n').slice(0, 4).join(' | '))
  await shot('stopped').catch(() => {})
} finally {
  console.log('window', await page.evaluate(() => [devicePixelRatio, innerWidth, innerHeight]).catch(() => '?'), 'errors', errors)
  await app.close()
}
