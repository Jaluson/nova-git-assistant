// Loaded into the app under test (--require, fixtures/electron.mjs). The windows of a test take no mouse messages
// from Windows: the tests drive a pointer of their own. Without this, a window of another test opening where the real
// cursor happens to rest tells this one that the pointer has left, and whatever hovering was about to show is called off.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- what --require loads has to be CommonJS
const { app } = require('electron')
app?.on('browser-window-created', (_, win) => win.setIgnoreMouseEvents(true))
