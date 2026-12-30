// The app as the end-to-end scripts start it: Playwright's Electron launcher, with its windows deaf to the real mouse.
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'

const quiet = fileURLToPath(new URL('./no-system-mouse.cjs', import.meta.url))

export const electron = {
  launch: (options) => _electron.launch({ ...options, args: ['--require', quiet, ...options.args] }),
}
