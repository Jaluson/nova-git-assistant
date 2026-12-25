import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, type BrowserWindow } from 'electron'
import { Tasks } from './guard'
import type { createLogger } from './logging'
import type { Store } from './store'

/** The identity Windows groups the window, its pin and its notifications by; electron-builder.yml has the same. */
export const appId = 'dev.novagit.assistant'
export const tasks = new Tasks()
/** Set once each, while the app starts (the window again when it is reopened). Everyone else only reads them. */
export let win: BrowserWindow
export let store: Store
export let logger: ReturnType<typeof createLogger>
export const setWindow = (value: BrowserWindow) => (win = value)
export const setStore = (value: Store) => (store = value)
export const setLogger = (value: typeof logger) => (logger = value)
/** The address of the app page; messages from any other page are refused. */
export const page = new URL(
  (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
    pathToFileURL(join(__dirname, '../renderer/index.html')).href,
).href
/** Windows draws its small icons best from ICO; other systems take the PNG. */
export const appIcon = join(__dirname, process.platform === 'win32' ? '../../build/icon.ico' : '../../build/icon.png')
export function repository(id: string) {
  const repo = store.value.repos.find((r) => r.id === id)
  if (!repo) throw Error('仓库未注册')
  return repo
}
