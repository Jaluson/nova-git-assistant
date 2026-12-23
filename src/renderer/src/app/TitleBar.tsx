import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  CloudDownload,
  GitBranch,
  Globe,
  Keyboard,
  LayoutGrid,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
} from 'lucide-react'
import type { MouseEvent } from 'react'
import type { Repo, Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import type { Form } from '@/ui/Dialog'
import { menuAt, type Options, type PlainOption, type Popup } from '@/ui/Menu'
import { remotePrompt } from '@/git/prompts/remote'
import { stashPrompt } from '@/git/prompts/stash'
import { Logo } from '@/features/welcome'
import { SyncPercent, WindowControls } from './Chrome'
import type { GitWrite } from './hooks/useGitWrite'

type Props = {
  id: string
  active?: Repo
  status?: Status
  /** Label of what is running, or ''. */
  busy: string
  loading: boolean
  /** The repository list has been read. */
  loaded: boolean
  sidebar: boolean
  toggleSidebar: () => void
  switching: boolean
  toggleSwitcher: (e: MouseEvent<HTMLElement>) => void
  overview: boolean
  toggleOverview: () => void
  add: PlainOption[]
  branchMenu: (s: Status) => Options
  pullHint: string
  write: GitWrite['write']
  prompt: (f: Form) => void
  menu: (p: Popup) => void
  show: (dialog: string) => void
  openPalette: () => void
  refresh: () => void
  onError: (message: string) => void
}

/** The window's title bar: the repository and branch, sync, and the window-wide tools. */
export function TitleBar(props: Props) {
  const { id, active, status, busy, loading, overview, add, branchMenu, pullHint, write, prompt, menu, show } = props
  const t = useTx()
  const ready = !!status && !busy
  const remoteOps = [
    { op: 'fetch', label: 'Fetch', icon: CloudDownload, count: 0, hint: '获取远程更新，不修改工作区' },
    { op: 'pull', label: 'Pull', icon: ArrowDownToLine, count: status?.behind ?? 0, hint: pullHint },
    { op: 'push', label: 'Push', icon: ArrowUpFromLine, count: status?.ahead ?? 0, hint: '推送当前分支' },
  ] as const
  return (
    <header className="bar" aria-label={t('仓库工具栏')}>
      <Logo />
      <button
        title={t('切换侧栏 ({keys})', { keys: keyLabel('sidebar') })}
        aria-label={t('切换侧栏')}
        aria-pressed={props.sidebar}
        onClick={props.toggleSidebar}
      >
        <PanelLeft />
      </button>
      <button
        className="repo"
        title={active?.path ?? t('选择仓库')}
        aria-label={t('当前仓库 {name}，切换仓库', { name: active?.name ?? '未选择' })}
        data-switcher-trigger
        aria-haspopup="dialog"
        aria-expanded={props.switching}
        onClick={props.toggleSwitcher}
      >
        <strong>
          <T>{active?.name ?? '选择仓库'}</T>
        </strong>
        <ChevronDown />
      </button>
      {status && (
        <button
          className="branch"
          title={status.branch || t('未提交')}
          aria-label={t('当前分支 {name}，切换分支', { name: status.branch || t('未提交') })}
          aria-haspopup="menu"
          onClick={(e) => menu(menuAt(e, branchMenu(status)))}
        >
          <GitBranch />
          <span>{status.branch || <T>未提交</T>}</span>
          <ChevronDown />
        </button>
      )}
      <button
        title={t('添加或克隆仓库')}
        aria-label={t('添加或克隆仓库')}
        onClick={(e) => menu(menuAt(e, add))}
      >
        <Plus />
      </button>
      <button
        title={t('仓库总览 ({keys})', { keys: keyLabel('overview') })}
        aria-label={t('仓库总览')}
        aria-pressed={overview}
        disabled={!props.loaded}
        onClick={props.toggleOverview}
      >
        <LayoutGrid />
      </button>
      <span className="separator" aria-hidden="true" />
      {status && !status.remotes.length ? (
        <button
          className="sync add-remote"
          disabled={!!busy}
          title={t('尚未配置远程仓库：添加后即可 Fetch、Pull、Push')}
          onClick={() => remotePrompt(prompt, write, status?.remotes.map((r) => r.name))}
        >
          <Globe />
          <span className="remote-label">
            <T>添加远程</T>
          </span>
        </button>
      ) : (
        <div className="sync-group" role="group" aria-label={t('远程同步')}>
          {remoteOps.map(({ op, label, icon: Icon, count, hint }) => (
            <button
              key={op}
              className={'sync' + (op === 'push' && count ? ' ready' : '') + (busy === label ? ' running' : '')}
              disabled={!!busy || !status?.remotes.length}
              aria-label={
                count ? t('{label}，{count} 个提交', { label, count }) : label
              }
              title={`${label} · ${status?.remotes.length ? t(hint) : t('请先添加远程仓库')}`}
              onClick={(e) =>
                status!.remotes.length === 1
                  ? void write({ op, remote: status!.remotes[0].name })
                  : menu(
                      menuAt(
                        e,
                        status!.remotes.map(({ name }) => [`${label} · ${name}`, () => void write({ op, remote: name })]),
                      ),
                    )
              }
            >
              {busy === label ? <RefreshCw className="spin" /> : <Icon />}
              <span className="remote-label">{label}</span>
              {busy === label ? <SyncPercent id={id} /> : !!count && <span className="badge accent">{count}</span>}
            </button>
          ))}
        </div>
      )}
      <button
        className="sync"
        title={t('储藏更改 ({keys})', { keys: keyLabel('stash') })}
        aria-label={t('储藏更改')}
        aria-haspopup="menu"
        disabled={!ready || !status.changes.length}
        onClick={(e) =>
          menu(
            menuAt(e, [
              ['储藏已跟踪的更改…', () => stashPrompt(prompt, write, false)],
              ['储藏全部（含未跟踪）…', () => stashPrompt(prompt, write, true)],
            ]),
          )
        }
      >
        <Archive />
        <span className="remote-label">
          <T>储藏</T>
        </span>
      </button>
      <div className="spacer" />
      <button
        title={t('刷新 ({keys})', { keys: keyLabel('refresh') })}
        aria-label={t('刷新')}
        disabled={!!busy || loading}
        onClick={props.refresh}
      >
        <RefreshCw />
      </button>
      <button
        title={t('命令面板 ({keys})', { keys: keyLabel('palette') })}
        aria-label={t('命令面板')}
        onClick={props.openPalette}
      >
        <Search />
      </button>
      <button
        title={t('快捷键 ({keys})', { keys: keyLabel('help') })}
        aria-label={t('快捷键')}
        onClick={() => show('快捷键')}
      >
        <Keyboard />
      </button>
      <button
        title={t('设置 ({keys})', { keys: keyLabel('settings') })}
        aria-label={t('设置')}
        onClick={() => show('设置')}
      >
        <SettingsIcon />
      </button>
      <WindowControls onError={props.onError} />
    </header>
  )
}
