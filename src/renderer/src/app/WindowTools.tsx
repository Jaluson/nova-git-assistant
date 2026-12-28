import { IconMore, IconSearch } from '@/icons'
import { useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import { IconButton } from '@/ui/Button'
import { grouped, menuFrom, type Options, type Popup } from '@/ui/Menu'

export type WindowToolsProps = { show: (dialog: string) => void; openPalette: () => void; menu: (p: Popup) => void }

/** The window-wide tools: in the toolbar, and in the title bar while no repository is open. `more` leads the menu. */
export function WindowTools({ show, openPalette, menu, more = [] }: WindowToolsProps & { more?: Options }) {
  const t = useTx()
  return (
    <>
      <IconButton icon={IconSearch} label={t('命令面板')} shortcut={keyLabel('palette')} onClick={openPalette} />
      <IconButton
        icon={IconMore}
        className="window-more"
        label={t('更多操作')}
        aria-haspopup="menu"
        onClick={(e) =>
          menu(
            menuFrom(
              e,
              grouped(more, [
                ['操作日志', () => show('操作日志')],
                ['快捷键', () => show('快捷键')],
                ['设置', () => show('设置')],
              ]),
              t('更多操作'),
            ),
          )
        }
      />
    </>
  )
}
