import type { CSSProperties, MouseEvent } from 'react'
import { IconBranch, IconChevronDown, IconFetch, IconGlobe, IconKeyboard, IconPaneBottom, IconPaneLeftClose, IconPaneLeftOpen, IconPaneRight, IconPull, IconPush, IconRefresh, IconSearch, IconSettings, IconStash } from '@/icons'
import type { Prefs, Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import { Button, IconButton } from '@/ui/Button'
import type { Form } from '@/ui/Dialog'
import { Glass } from '@/ui/Glass'
import { menuAt, type Options, type Popup } from '@/ui/Menu'
import { Segmented } from '@/ui/Segmented'
import { tip } from '@/ui/Tooltip'
import type { View } from '@/git/context'
import { remotePrompt } from '@/git/prompts/remote'
import { stashPrompt } from '@/git/prompts/stash'
import { useFullTurn } from '@/motion/turn'
import type { GitWrite } from './hooks/useGitWrite'
import { ProgressLine, SyncPercent } from './StatusBar'

type Props = {
  id: string
  status?: Status
  /** Label of what holds the repository, or '': its commands are disabled. */
  busy: string
  /** Label of what is under way and may animate, or ''. */
  working: string
  /** Whose progress the line shows: the open repository, or '' while cloning. */
  progressKey: string
  loading: boolean
  /** The open view; none while the overview or a comparison is in its place. */
  view?: View
  setView: (view: View) => void
  prefs?: Prefs
  save: (prefs: Partial<Prefs>) => void
  branchMenu: (s: Status) => Options
  pullHint: string
  write: GitWrite['write']
  prompt: (f: Form) => void
  menu: (p: Popup) => void
  show: (dialog: string) => void
  openPalette: () => void
  refresh: () => void
}

/** What is done with the open repository: its branch, its views, syncing it, and the window-wide tools. */
export function Toolbar(props: Props) {
  const { id, status, busy, working, loading, view, setView, prefs, save, branchMenu, pullHint, write, prompt, menu, show } = props
  const t = useTx()
  const ready = !!status && !busy
  const remotes = status?.remotes ?? []
  const sync = (e: MouseEvent<HTMLElement>, op: 'fetch' | 'pull' | 'push', label: string) =>
    remotes.length === 1
      ? void write({ op, remote: remotes[0]!.name })
      : menu(menuAt(e, remotes.map(({ name }) => [`${label} · ${name}`, () => void write({ op, remote: name })])))
  const remoteOps = [
    { op: 'fetch', label: 'Fetch', icon: IconFetch, count: 0, hint: '获取远程更新，不修改工作区' },
    { op: 'pull', label: 'Pull', icon: IconPull, count: status?.behind ?? 0, hint: pullHint },
    { op: 'push', label: 'Push', icon: IconPush, count: status?.ahead ?? 0, hint: '推送当前分支' },
  ] as const
  const { turning, onAnimationIteration } = useFullTurn(loading)
  const branch = status?.branch || t('未提交')
  const stacked = prefs?.historyLayout === 'bottom'
  return (
    <div className="bar" role="toolbar" aria-label={t('仓库工具栏')} data-glass="thin">
      <Glass />
      {status && (
        <>
          <Button
            variant="ghost"
            className="branch"
            data-mark="branch"
            icon={IconBranch}
            aria-label={t('当前分支 {name}，切换分支', { name: branch })}
            aria-haspopup="menu"
            hint={branch}
            onClick={(e) => menu(menuAt(e, branchMenu(status)))}
          >
            <span>{status.branch || <T>未提交</T>}</span>
            <IconChevronDown />
          </Button>
          <Segmented
            label="视图"
            value={view ?? ('' as View)}
            onChange={setView}
            options={[
              [
                'changes',
                <>
                  <T>工作区</T>
                  {!!status.changes.length && <span className="badge">{status.changes.length}</span>}
                </>,
                t('工作区 ({keys})', { keys: keyLabel('changes') }),
              ],
              ['history', <T>历史</T>, t('历史 ({keys})', { keys: keyLabel('history') })],
              ['insights', <T>概况</T>, t('概况 ({keys})', { keys: keyLabel('insights') })],
            ]}
          />
          {(view === 'changes' || (view === 'history' && !stacked)) && (
            <IconButton
              className="view-tool"
              icon={prefs?.middle ? IconPaneLeftClose : IconPaneLeftOpen}
              label={prefs?.middle ? t('折叠列表') : t('展开列表')}
              onClick={() => save({ middle: prefs?.middle ? 0 : 360 })}
            />
          )}
          {view === 'history' && (
            <IconButton
              className="view-tool"
              icon={stacked ? IconPaneRight : IconPaneBottom}
              label={stacked ? t('把提交详情放到右侧') : t('把提交详情放到下方')}
              onClick={() => save({ historyLayout: stacked ? 'right' : 'bottom' })}
            />
          )}
        </>
      )}
      <div className="spacer" />
      {status && !remotes.length ? (
        <Button variant="ghost" className="sync add-remote" icon={IconGlobe} disabled={!!busy} hint={t('尚未配置远程仓库：添加后即可 Fetch、Pull、Push')} onClick={() => remotePrompt(prompt, write, [])}>
          <span className="remote-label">
            <T>添加远程</T>
          </span>
        </Button>
      ) : (
        status && (
          <div className="sync-group" role="group" aria-label={t('远程同步')}>
            {remoteOps.map(({ op, label, icon: Icon, count, hint }) => {
              const running = working === label
              return (
                <button
                  key={op}
                  className="sync"
                  data-op={op}
                  data-mark={op === 'push' ? 'push' : undefined}
                  data-running={running || undefined}
                  disabled={!!busy}
                  aria-label={count ? t('{label}，{count} 个提交', { label, count }) : label}
                  {...tip(`${label} · ${t(hint)}`)}
                  onClick={(e) => sync(e, op, label)}
                >
                  <Icon />
                  <span className="remote-label">{label}</span>
                  {op !== 'fetch' && (
                    // What waits to go this way stands in the button as water (styles/ambient.css).
                    <span
                      className="tide"
                      aria-hidden="true"
                      data-empty={!count || running || undefined}
                      style={{ '--level': Math.min(28 + 4 * count, 60) + '%' } as CSSProperties}
                    >
                      <i />
                      <i />
                      <b />
                      <b />
                      <b />
                    </span>
                  )}
                  {running ? <SyncPercent id={id} /> : !!count && <span className="badge accent">{count}</span>}
                </button>
              )
            })}
          </div>
        )
      )}
      {status && (
        <Button
          variant="ghost"
          className="sync"
          icon={IconStash}
          aria-label={t('储藏更改')}
          aria-haspopup="menu"
          hint={t('储藏更改 ({keys})', { keys: keyLabel('stash') })}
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
          <span className="remote-label">
            <T>储藏</T>
          </span>
        </Button>
      )}
      <IconButton icon={IconRefresh} className="refresh" data-running={turning || undefined} onAnimationIteration={onAnimationIteration} label={t('刷新')} shortcut={keyLabel('refresh')} disabled={!!busy || loading} onClick={props.refresh} />
      <IconButton icon={IconSearch} label={t('命令面板')} shortcut={keyLabel('palette')} onClick={props.openPalette} />
      <IconButton icon={IconKeyboard} label={t('快捷键')} shortcut={keyLabel('help')} onClick={() => show('快捷键')} />
      <IconButton icon={IconSettings} label={t('设置')} shortcut={keyLabel('settings')} onClick={() => show('设置')} />
      <ProgressLine busy={!!working} id={props.progressKey} />
    </div>
  )
}
