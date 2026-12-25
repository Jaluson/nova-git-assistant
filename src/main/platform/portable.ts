import { mkdirSync, mkdtempSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import { appId } from '../context'
import { mt } from '../lang'

// The portable build is one file that unpacks itself into a temporary folder on every start and runs from there.
// Its launcher says where the file itself is through the environment.

const {
  PORTABLE_EXECUTABLE_APP_FILENAME: name,
  PORTABLE_EXECUTABLE_FILE: file,
  PORTABLE_EXECUTABLE_DIR: folder,
} = process.env
// Taken out, so that nothing started from here (a terminal, an editor, Git hooks) passes them on to another copy.
delete process.env.PORTABLE_EXECUTABLE_APP_FILENAME
delete process.env.PORTABLE_EXECUTABLE_FILE
delete process.env.PORTABLE_EXECUTABLE_DIR
/**
 * The file the user started, in the portable build. A program started by another portable app inherits that app's
 * variables, so the name they carry has to be this app's: the launcher takes it from the package name, as long as
 * the product name in electron-builder.yml is not plain ASCII.
 */
const portableFile = app.isPackaged && name === app.getName() ? file : undefined
/** What Windows may keep and start later: the unpacked program is gone once the app quits. */
export const launchPath = portableFile ?? process.execPath
/** Pinned to the taskbar, the portable build has to start its own file, not the unpacked copy that is running. */
export function setRelaunch(window: BrowserWindow) {
  if (portableFile)
    window.setAppDetails({
      appId,
      appIconPath: portableFile,
      relaunchCommand: `"${portableFile}"`,
      relaunchDisplayName: mt('Nova-Git 助手'),
    })
}
/**
 * Keeps settings, logs and caches beside the portable file, so they travel with it. A folder that cannot be
 * written to leaves them where an installed copy has them, and the reason is returned for the log.
 * Call before anything asks for these paths.
 */
export function usePortableData() {
  if (!portableFile || !folder) return
  const data = join(folder, 'NovaGit-data')
  try {
    mkdirSync(data, { recursive: true })
    rmdirSync(mkdtempSync(join(data, 'probe-')))
  } catch (e) {
    return `portable data folder not writable: ${String(e)}`
  }
  app.setPath('userData', data)
  app.setAppLogsPath(join(data, 'logs'))
}
