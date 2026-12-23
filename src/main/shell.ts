import { app, nativeImage } from 'electron'
import { byRecent } from '../shared/repos'
import { store } from './context'
import { watchOpen } from './watchers'

/** Things that follow the repository list: the file watcher and the taskbar jump list. */
export function syncShell() {
  watchOpen()
  if (app.isPackaged && process.platform === 'win32')
    try {
      app.setJumpList([
        {
          type: 'tasks',
          items: byRecent(store.value.repos).slice(0, 8).map((r) => ({
            type: 'task' as const,
            title: r.name,
            description: r.path,
            program: process.execPath,
            args: `--visit=${r.id}`,
            iconPath: process.execPath,
            iconIndex: 0,
          })),
        },
      ])
    } catch {
      // The jump list is a convenience.
    }
}
let badge: Electron.NativeImage | undefined
/** A 16×16 accent dot, drawn pixel by pixel so no image file has to ship. */
export function badgeIcon() {
  if (badge) return badge
  const size = 16
  const buffer = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - 7.5, y - 7.5)
      const alpha = Math.max(0, Math.min(1, 7.5 - distance))
      const i = (y * size + x) * 4
      buffer.set([0xfc, 0x5d, 0x6d, Math.round(alpha * 255)], i) // BGRA of #6d5dfc
    }
  return (badge = nativeImage.createFromBitmap(buffer, { width: size, height: size }))
}
