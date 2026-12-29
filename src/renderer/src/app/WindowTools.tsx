import { IconKeyboard, IconLog, IconSearch, IconSettings } from '@/icons'
import { useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import { IconButton } from '@/ui/Button'

export type WindowToolsProps = { show: (dialog: string) => void; openPalette: () => void }

/** The app's own tools, in the title bar. What acts on a repository is in the toolbar under it. */
export function WindowTools({ show, openPalette }: WindowToolsProps) {
  const t = useTx()
  return (
    <>
      <IconButton icon={IconSearch} label={t('命令面板')} shortcut={keyLabel('palette')} onClick={openPalette} />
      <IconButton icon={IconLog} label={t('操作日志')} onClick={() => show('操作日志')} />
      <IconButton icon={IconKeyboard} label={t('快捷键')} shortcut={keyLabel('help')} onClick={() => show('快捷键')} />
      <IconButton icon={IconSettings} label={t('设置')} shortcut={keyLabel('settings')} onClick={() => show('设置')} />
    </>
  )
}
