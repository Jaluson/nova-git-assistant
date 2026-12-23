import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { page, win } from '../context'
import { redact } from '../git'
import { verifySource } from '../guard'

/** Throws unless the message comes from the main frame of this window's page. Every channel goes through it. */
function fromPage(e: Pick<IpcMainEvent, 'sender' | 'senderFrame'>) {
  verifySource(e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame, e.senderFrame?.url ?? '', page)
}
export function handle(channel: string, fn: (...args: unknown[]) => Promise<unknown>) {
  ipcMain.handle(channel, async (e: IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      fromPage(e)
      return await fn(...args)
    } catch (e) {
      throw Error(redact(e instanceof Error ? e.message : String(e)).slice(0, 6000), { cause: e })
    }
  })
}
/** One-way messages from the page: a message from anywhere else is dropped; the caller parses the rest. */
export function listen(channel: string, fn: (raw: unknown) => void) {
  ipcMain.on(channel, (e, raw: unknown) => {
    try {
      fromPage(e)
    } catch {
      return
    }
    fn(raw)
  })
}
