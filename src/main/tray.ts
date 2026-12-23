import { app, Menu, Tray } from 'electron'
import { byRecent } from '../shared/repos'
import { appIcon, logger, store } from './context'
import { mt } from './lang'
import { request, showRepo, showWindow } from './show'

let tray: Tray | undefined

/** Whether the window can be put away into the tray and brought back from it. */
export const inTray = () => !!tray && !tray.isDestroyed()

function menu() {
  const act = (run: () => void) => () => {
    showWindow()
    run()
  }
  return Menu.buildFromTemplate([
    { label: mt('显示窗口'), click: showWindow },
    {
      label: mt('最近仓库'),
      enabled: store.value.repos.length > 0,
      // An ampersand would mark the next letter as the key for the entry.
      submenu: byRecent(store.value.repos)
        .slice(0, 8)
        .map((r) => ({ label: r.name.replace(/&/g, '&&'), click: () => void showRepo(r.id) })),
    },
    { type: 'separator' },
    // The page runs it like its own batch Fetch, so the window need not come up for it.
    { label: mt('全部获取'), enabled: store.value.repos.length > 0, click: () => request('fetchAll') },
    { label: mt('设置'), click: act(() => request('settings')) },
    { type: 'separator' },
    { label: mt('退出'), click: () => app.quit() },
  ])
}
/** Creates the tray icon. A system without a tray just goes without: closing the window then quits. */
export function createTray() {
  if (inTray()) return
  try {
    tray = new Tray(appIcon)
    tray.setToolTip(mt('Nova-Git 助手'))
    tray.on('click', showWindow)
    // Built when it is opened, so repositories and the language are the current ones.
    tray.on('right-click', () => tray?.popUpContextMenu(menu()))
  } catch (e) {
    tray = undefined
    void logger.write('main', 'no tray: ' + String(e))
  }
}
