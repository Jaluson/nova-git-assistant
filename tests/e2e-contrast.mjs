// Text on glass, measured in the real window: every text on screen against the least favourable pixel behind it. The
// words are made invisible for one picture, so what is measured is the glass, the backdrop and the ground of the control.
import { _electron as electron } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { closeApp, createSandbox } from './fixtures/big-repo.mjs'
import { seedProfile } from './profile.mjs'

const LEAST = 4.5
const sb = createSandbox('nova-contrast-')
const repo = join(sb.base, 'demo')
mkdirSync(join(repo, 'src'), { recursive: true })
sb.git(repo, 'init', '-q', '-b', 'main')
const code = (n) => `// step ${n}\nexport const answer = ${n}\nexport function name(value: string) {\n  return value + 'text'\n}\n`
for (const n of [1, 2, 3, 4]) {
  writeFileSync(join(repo, 'src/code.ts'), code(n))
  sb.git(repo, 'add', '.')
  sb.git(repo, 'commit', '-qm', `feat: change ${n}`)
}
sb.git(repo, 'tag', 'v1.0')
sb.git(repo, 'branch', 'topic')
writeFileSync(join(repo, 'src/code.ts'), code(9))
writeFileSync(join(repo, 'src/new.ts'), 'export {}\n')

/** The texts that can be seen: where they are, their colour and how opaque they are drawn. */
const texts = (page) =>
  page.evaluate(() => {
    const out = []
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const rgba = (color) => {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    const modal = [...document.querySelectorAll('dialog[open], [role=menu]')].at(-1)
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node; (node = walk.nextNode()); ) {
      const el = node.parentElement
      if (!node.data.trim() || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      // What cannot be used now is faded on purpose, and so is all behind a dialog or in the shadow of a menu.
      if (el.closest(':disabled, [aria-disabled=true], [inert], .sr-only') || (modal && !modal.contains(el))) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      // Only the part that is drawn: what a scroller or an ellipsis cuts off would be measured against its neighbours.
      let { left, top, right, bottom } = range.getBoundingClientRect()
      for (let at = el; at && at !== document.body; at = at.parentElement) {
        const style = getComputedStyle(at)
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
        const clip = at.getBoundingClientRect()
        ;[left, top, right, bottom] = [Math.max(left, clip.left), Math.max(top, clip.top), Math.min(right, clip.right), Math.min(bottom, clip.bottom)]
      }
      const box = new DOMRect(left, top, right - left, bottom - top)
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      const hit = document.elementFromPoint(x, y)
      if (right - left < 2 || bottom - top < 2 || !hit || !(el.contains(hit) || hit.contains(el))) continue
      let opacity = 1
      for (let at = el; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity)
      const [r, g, b, a] = rgba(getComputedStyle(el).color)
      out.push({ text: node.data.trim().slice(0, 30), where: el.closest('[class]')?.className.toString().slice(0, 50), color: [r, g, b], alpha: (a / 255) * opacity, box: [box.x, box.y, box.width, box.height] })
    }
    return out
  })

/** For each text the lowest contrast with any pixel behind it; computed in the main process, which can read a PNG. */
const measure = (app, png, list, width) =>
  app.evaluate(
    ({ nativeImage }, [data, list, width]) => {
      const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
      const size = image.getSize()
      const px = image.toBitmap()
      const scale = size.width / width
      const linear = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      const light = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
      return list.map(({ box, color, alpha, ...rest }) => {
        let worst = 99
        const [x0, y0] = [Math.max(0, Math.floor(box[0] * scale)), Math.max(0, Math.floor(box[1] * scale))]
        const [x1, y1] = [Math.min(size.width, (box[0] + box[2]) * scale), Math.min(size.height, (box[1] + box[3]) * scale)]
        for (let y = y0; y < y1; y += 2)
          for (let x = x0; x < x1; x += 2) {
            const i = (y * size.width + x) * 4
            const back = [px[i + 2], px[i + 1], px[i]]
            const a = light(color.map((c, n) => c * alpha + back[n] * (1 - alpha)))
            const b = light(back)
            worst = Math.min(worst, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05))
          }
        return { ...rest, contrast: Math.round(worst * 100) / 100 }
      })
    },
    [png.toString('base64'), list, width],
  )

async function check(theme) {
  const profile = join(sb.base, `profile-${theme}`)
  mkdirSync(profile)
  seedProfile(profile, {
    revision: 2,
    width: 1440,
    height: 900,
    active: 'demo',
    tabs: ['demo'],
    repos: [{ id: 'demo', name: 'demo', path: repo, star: true }],
    prefs: { theme, closeAction: 'quit' },
  })
  const launch = (dir) => electron.launch({ args: [`--user-data-dir=${dir}`, '.'], env: { ...sb.env, NOVA_USER_DATA: dir }, timeout: 30000 })
  let app = await launch(profile)
  const low = new Map()
  let count = 0
  let least = 99
  try {
    let page = await app.firstWindow()
    page.setDefaultTimeout(12000)
    const look = async (name) => {
      await page.mouse.move(0, 0)
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running') && !document.querySelector('.skeleton, [aria-busy=true]'))
      const list = await texts(page)
      const style = await page.addStyleTag({ content: '* { color: transparent !important; caret-color: transparent !important; text-shadow: none !important; transition: none !important } ::placeholder { color: transparent !important }' })
      const png = await page.screenshot()
      await style.evaluate((el) => el.remove())
      const found = await measure(app, png, list, await page.evaluate(() => innerWidth))
      count += found.length
      for (const f of found) {
        least = Math.min(least, f.contrast)
        if (f.contrast < LEAST) low.set(`${f.where}|${f.contrast}`, `${name}：${f.contrast}  “${f.text}”  .${f.where}`)
      }
    }
    await page.locator('.ws-line').first().waitFor()
    await look('工作区')
    await page.keyboard.press('Control+2')
    await page.locator('.ws-commit').nth(1).click()
    await page.locator('.ws-info').first().waitFor()
    await look('历史')
    await page.locator('.ws-commit').nth(2).click({ button: 'right' })
    await page.getByRole('menu').waitFor()
    await look('菜单')
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({ state: 'detached' })
    await page.keyboard.press('Control+3')
    await page.getByTestId('insights').waitFor()
    await look('概况')
    await page.keyboard.press('Control+,')
    await page.locator('.settings-nav').waitFor()
    await look('设置')
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
    await page.keyboard.press('Control+K')
    await page.getByRole('dialog', { name: '命令面板' }).waitFor()
    await look('命令面板')
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({ state: 'detached' })
    await page.keyboard.press('Control+Shift+O')
    await page.locator('.overview').waitFor()
    await look('工作空间总览')
    // The welcome page is for an empty list of repositories.
    await closeApp(app)
    const empty = profile + '-empty'
    mkdirSync(empty)
    seedProfile(empty, { revision: 2, width: 1440, height: 900, active: '', tabs: [], repos: [], prefs: { theme, closeAction: 'quit' } })
    app = await launch(empty)
    page = await app.firstWindow()
    page.setDefaultTimeout(12000)
    await page.locator('.welcome').waitFor()
    await look('欢迎页')
  } finally {
    await closeApp(app)
  }
  console.log(`${low.size ? 'FAIL' : 'ok  '} ${theme}：${count} 处文字，最低 ${least}`)
  for (const line of low.values()) console.log('     ' + line)
  return low.size
}

try {
  assert.ok(sb.base)
  const all = [['light'], ['dark']]
  let failed = 0
  // Three windows at a time.
  await Promise.all([0, 1, 2].map(async () => {
    for (let next; (next = all.shift()); ) {
      // Added after the wait: `failed +=` would read the sum before it and drop what the others found meanwhile.
      const low = await check(...next)
      failed += low
    }
  }))
  assert.equal(failed, 0, `有 ${failed} 处文字低于 ${LEAST}`)
  console.log('文字对比度 e2e OK')
} finally {
  sb.cleanup?.()
}
process.exit()
