const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
app.setPath('userData', join(app.getPath('temp'), 'nova-prototype-render'))
const only = process.argv.slice(2).filter((a) => /^(mountains|lake|leaves)(-dusk)?$/.test(a))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  try {
    await win.loadFile(join(__dirname, 'render.html'))
    for (const name of only.length ? only : ['mountains', 'lake', 'leaves', 'mountains-dusk', 'lake-dusk', 'leaves-dusk']) {
      const [sharp, soft, thin] = await win.webContents.executeJavaScript(`render('${name}',3840,2400,[1536,960,17])`)
      const [smaller] = await win.webContents.executeJavaScript(`render('${name}',2560,1600,[1536,960,17])`)
      for (const [file, data] of [[name + '.webp', sharp], [name + '-2k.webp', smaller], [name + '-soft.webp', soft], [name + '-thin.webp', thin]]) {
        const bytes = Buffer.from(data, 'base64')
        writeFileSync(join(__dirname, '../../../src/renderer/src/assets/bg', file), bytes)
        console.log(file, Math.round(bytes.length / 1024) + ' KB')
      }
    }
  } catch (e) { console.error(e); process.exitCode = 1 }
  app.quit()
})
