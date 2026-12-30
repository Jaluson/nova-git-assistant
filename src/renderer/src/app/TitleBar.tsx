import { type ComponentProps, type MouseEvent, useCallback, useEffect, useState } from 'react'
import { IconGrid, IconPaneLeft, IconPlus } from '@/icons'
import { useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import { IconButton } from '@/ui/Button'
import { errorText } from '@/git/session'
import { Logo } from '@/features/welcome'
import { api } from './bridge'
import { TabStrip } from './TabStrip'
import { WindowTools, type WindowToolsProps } from './WindowTools'

type Props = ComponentProps<typeof TabStrip> & WindowToolsProps & {
  /** Sidebar and toolbar are folded away. */
  bare: boolean
  /** The repository list has been read. */
  loaded: boolean
  sidebar: boolean
  toggleSidebar: () => void
  /** How much waits in the sidebar; said on its button while it is folded away. */
  troubles: number
  /** The list of repositories to open is showing. */
  switching: boolean
  toggleSwitcher: (e: MouseEvent<HTMLElement>) => void
  overview: boolean
  toggleOverview: () => void
  onError: (message: string) => void
}
/** The top of the window: the workspaces, and the window's own buttons. */
export function TitleBar({ loaded, sidebar, toggleSidebar, troubles, switching, toggleSwitcher, overview, toggleOverview, onError, bare, show, openPalette, ...tabs }: Props) {
  const t = useTx()
  return (
    <header className="title">
      <Logo />
      <IconButton icon={IconPaneLeft} label={t('切换侧栏')} shortcut={keyLabel('sidebar')} pressed={sidebar && !bare} disabled={bare} badge={sidebar || bare ? 0 : troubles} data-side-toggle onClick={toggleSidebar} />
      <TabStrip {...tabs} />
      <IconButton
        icon={IconPlus}
        label={t('切换或添加仓库、新建工作空间')}
        data-switcher-trigger
        aria-haspopup="dialog"
        aria-expanded={switching}
        disabled={!loaded}
        onClick={toggleSwitcher}
      />
      <div className="spacer" />
      <div className="tray title-tools" role="group" aria-label={t('应用工具')}>
        <WindowTools show={show} openPalette={openPalette} />
        <IconButton
          icon={IconGrid}
          label={t('工作空间总览')}
          shortcut={keyLabel('overview')}
          pressed={overview}
          disabled={!loaded}
          onClick={toggleOverview}
        />
      </div>
      <WindowControls onError={onError} />
    </header>
  )
}

function WindowControls({ onError }: { onError: (message: string) => void }) {
  const t = useTx()
  const [maximized, setMaximized] = useState(false)
  const failed = useCallback((e: unknown) => onError(errorText(e)), [onError])
  useEffect(() => {
    let pending = true
    const unsubscribe = api.onMaximized((value) => {
      pending = false
      setMaximized(value)
    })
    api
      .isMaximized()
      .then((value) => {
        if (pending) setMaximized(value)
      })
      .catch(failed)
    return () => {
      pending = false
      unsubscribe()
    }
  }, [failed])
  const control = (op: Parameters<typeof api.windowControl>[0]) => () => void api.windowControl(op).catch(failed)
  // Drawn on whole pixels, like the caption buttons of Windows itself.
  return (
    <div className="window-controls" role="group" aria-label={t('窗口控制')}>
      <button aria-label={t('最小化')} onClick={control('minimize')}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5.5h10" />
        </svg>
      </button>
      <button aria-label={maximized ? t('还原窗口') : t('最大化')} onClick={control('toggleMaximize')}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          {maximized ? (
            <path d="M.5 3.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1zM2.7.5H8A1.5 1.5 0 0 1 9.5 2v5.3" />
          ) : (
            <rect x="0.5" y="0.5" width="9" height="9" rx="1.2" />
          )}
        </svg>
      </button>
      <button className="window-close" aria-label={t('关闭窗口')} onClick={control('close')}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="m.5.5 9 9M9.5.5l-9 9" />
        </svg>
      </button>
    </div>
  )
}
