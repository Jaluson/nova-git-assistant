const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
app.setPath('userData', join(app.getPath('temp'), 'nova-prototype-render'))
const only = process.argv.slice(2).filter((a) => /^(mountains|lake|leaves)$/.test(a))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  try {
    await win.loadFile(join(__dirname, 'render.html'))
    for (const name of only.length ? only : ['mountains', 'lake', 'leaves']) {
      const [sharp, soft, thin] = await win.webContents.executeJavaScript(`render('${name}',3840,2400,[1536,960,17])`)
      for (const [file, data] of [[name + '.webp', sharp], [name + '-soft.webp', soft], [name + '-thin.webp', thin]]) {
        const bytes = Buffer.from(data, 'base64')
        writeFileSync(join(__dirname, '..', 'bg', file), bytes)
        console.log(file, Math.round(bytes.length / 1024) + ' KB')
      }
    }
  } catch (e) { console.error(e); process.exitCode = 1 }
  app.quit()
})
