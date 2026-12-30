// Draws every picture of the app icon and the installer: `npm run icons`. Needs a build machine with Electron only.
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { full, sizes } = require('./icon.svg.cjs')

const root = join(__dirname, '../..')
const data = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
const picture = (file) => 'data:image/webp;base64,' + readFileSync(join(__dirname, file)).toString('base64')

/** The entries of an ICO file, each a PNG. */
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let at = head.length
  images.forEach(({ size, png }, i) => {
    const e = 6 + i * 16
    head.writeUInt8(size % 256, e)
    head.writeUInt8(size % 256, e + 1)
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(png.length, e + 8)
    head.writeUInt32LE(at, e + 12)
    at += png.length
  })
  return Buffer.concat([head, ...images.map((i) => i.png)])
}
/** A 24-bit BMP, the one format the installer reads. */
function bmp(width, height, rgba) {
  const row = Math.ceil((width * 3) / 4) * 4
  const out = Buffer.alloc(54 + row * height)
  out.write('BM')
  out.writeUInt32LE(out.length, 2)
  out.writeUInt32LE(54, 10)
  out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18)
  out.writeInt32LE(height, 22)
  out.writeUInt16LE(1, 26)
  out.writeUInt16LE(24, 28)
  out.writeUInt32LE(row * height, 34)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4
      const to = 54 + (height - 1 - y) * row + x * 3
      out[to] = rgba[from + 2]
      out[to + 1] = rgba[from + 1]
      out[to + 2] = rgba[from]
    }
  return out
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<canvas></canvas>')
  /** Runs `draw(ctx, images)` on a canvas; gives the PNG or the plain pixels. */
  const draw = async (width, height, images, body, pixels = false) => {
    const result = await win.webContents.executeJavaScript(`(async () => {
      const c = document.createElement('canvas'); c.width = ${width}; c.height = ${height}
      const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'
      const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src })
      const images = await Promise.all(${JSON.stringify(images)}.map(load))
      ;(${body})(ctx, images)
      return ${pixels} ? Array.from(ctx.getImageData(0, 0, ${width}, ${height}).data) : c.toDataURL('image/png').split(',')[1]
    })()`)
    return pixels ? Uint8Array.from(result) : Buffer.from(result, 'base64')
  }
  const icon = (size) => draw(size, size, [data(sizes[size] ?? full)], `(ctx, [i]) => ctx.drawImage(i, 0, 0, ${size}, ${size})`)

  const entries = []
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) entries.push({ size, png: await icon(size) })
  writeFileSync(join(root, 'build/icon.ico'), ico(entries))
  writeFileSync(join(root, 'build/icon.png'), await icon(512))
  writeFileSync(join(root, 'build/icon.svg'), full + '\n')
  writeFileSync(join(root, 'src/renderer/src/assets/app-icon.png'), await icon(128))

  const mountains = picture('mountains.webp')
  // The left side of the welcome and finish pages, and the strip at the top of the others.
  const side = await draw(164, 314, [mountains, data(full)], `(ctx, [m, i]) => {
    const h = m.height, w = h * 164 / 314; ctx.drawImage(m, (m.width - w) * 0.34, 0, w, h, 0, 0, 164, 314)
    ctx.drawImage(i, 54, 56, 56, 56) }`, true)
  writeFileSync(join(root, 'build/installerSidebar.bmp'), bmp(164, 314, side))
  const head = await draw(150, 57, [mountains, data(full)], `(ctx, [m, i]) => {
    const w = m.width * 0.62, h = w * 57 / 150; ctx.drawImage(m, m.width * 0.2, m.height * 0.3, w, h, 0, 0, 150, 57)
    ctx.drawImage(i, 106, 12, 33, 33) }`, true)
  writeFileSync(join(root, 'build/installerHeader.bmp'), bmp(150, 57, head))
  // What the portable build shows while it unpacks itself, before there is any app to draw a start screen.
  const splash = await draw(360, 220, [data(full)], `(ctx, [i]) => {
    ctx.fillStyle = '#141518'; ctx.fillRect(0, 0, 360, 220)
    const glow = ctx.createRadialGradient(180, 78, 0, 180, 78, 150)
    glow.addColorStop(0, 'rgba(242, 111, 55, 0.10)'); glow.addColorStop(1, 'rgba(242, 111, 55, 0)')
    ctx.fillStyle = glow; ctx.fillRect(0, 0, 360, 220)
    ctx.strokeStyle = '#2c2e34'; ctx.strokeRect(0.5, 0.5, 359, 219)
    ctx.drawImage(i, 148, 46, 64, 64)
    ctx.textAlign = 'center'; ctx.fillStyle = '#f1eee7'
    ctx.font = '600 17px "Segoe UI", "Microsoft YaHei UI", sans-serif'; ctx.fillText('Nova-Git', 180, 144)
    ctx.fillStyle = '#8b8e96'; ctx.font = '12px "Segoe UI", "Microsoft YaHei UI", sans-serif'
    ctx.fillText('正在启动 · Starting…', 180, 176) }`, true)
  writeFileSync(join(root, 'build/splash.bmp'), bmp(360, 220, splash))
  app.quit()
}).catch((e) => { console.error(e); app.exit(1) })
