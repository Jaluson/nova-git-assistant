import { app, nativeImage } from 'electron'
import { accentColors } from '../shared/accents'
import type { Prefs } from '../shared/ipc'
import { byRecent } from '../shared/repos'
import { store, win } from './context'
import { mt } from './lang'
import { launchPath } from './platform/portable'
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
            program: launchPath,
            args: `--visit=${r.id}`,
            iconPath: launchPath,
            iconIndex: 0,
          })),
        },
      ])
    } catch {
      // The jump list is a convenience.
    }
}
let pending = 0
/** The dot on the taskbar button that says there is something to commit or push; without a count it is drawn again. */
export function showBadge(count = pending) {
  pending = count
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return
  win.setOverlayIcon(count > 0 ? badgeIcon(store.value.prefs) : null, count > 0 ? mt('{count} 个未提交的改动', { count }) : '')
}
let badge: { color: string; image: Electron.NativeImage } | undefined
/** A 16×16 dot in the accent, drawn pixel by pixel so no image file has to ship. */
function badgeIcon({ accent, accentColor }: Pick<Prefs, 'accent' | 'accentColor'>) {
  const color = accent === 'custom' ? accentColor : accentColors[accent]
  if (badge?.color === color) return badge.image
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  const size = 16
  const buffer = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - 7.5, y - 7.5)
      const alpha = Math.max(0, Math.min(1, 7.5 - distance))
      const i = (y * size + x) * 4
      // Blue first, and each part scaled by the opacity, as the system reads it.
      buffer.set([b, g, r, 255].map((part) => Math.round(part * alpha)), i)
    }
  const image = nativeImage.createFromBitmap(buffer, { width: size, height: size })
  badge = { color, image }
  return image
}
