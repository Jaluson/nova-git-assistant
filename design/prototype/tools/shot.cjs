// Turns a picture into a smaller PNG for a quick look: electron shot.cjs in.webp out.png width
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
app.setPath('userData', require('node:path').join(app.getPath('temp'), 'nova-prototype-shot'))
const [src, dst, w] = process.argv.slice(-3)
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  const url = await win.webContents.executeJavaScript(`(async()=>{const i=new Image();i.src='data:image/webp;base64,${readFileSync(src).toString('base64')}';await i.decode();const c=document.createElement('canvas');c.width=${w};c.height=Math.round(${w}*i.height/i.width);c.getContext('2d').drawImage(i,0,0,c.width,c.height);return c.toDataURL('image/png')})()`)
  writeFileSync(dst, Buffer.from(url.split(',')[1], 'base64')); app.quit()
})
