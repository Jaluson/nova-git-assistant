import { IconFolderOpen, IconFolderPlus, IconFolderSearch, IconFork, IconKeyboard, IconRepo, IconSettings, IconStar, IconWarn } from '@/icons'
import type { Action, State } from '@shared/ipc'
import { headline } from '@shared/repos'
import { byRecent } from '@shared/repos'
import { keyLabel } from '@/lib/shortcuts'
import { T, useTx } from '@/lib/i18n'
import type { PlainOption } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import { Glass } from '@/ui/Glass'
import { EmptyState } from '@/ui/EmptyState'
import { WelcomeArt } from '@/art'
import appIcon from '@/assets/app-icon.png'

export function Logo() {
  return (
    <span className="logo" aria-hidden="true">
      <img src={appIcon} alt="" draggable={false} />
    </span>
  )
}

const cards = [
  { icon: IconFolderOpen, title: '打开仓库', text: '添加本机已有的 Git 仓库根目录。', key: keyLabel('open') },
  { icon: IconFolderPlus, title: '初始化仓库', text: '把一个普通目录变成新的 Git 仓库。' },
  { icon: IconFork, title: '克隆仓库', text: '从 HTTPS、SSH 或本地地址复制到空目录。' },
  { icon: IconFolderSearch, title: '扫描添加仓库', text: '扫描一个存放项目的文件夹，可以一次添加其中所有的 Git 仓库。' },
]

export function Welcome({
  state,
  failed,
  startFailed,
  reason,
  loading,
  busy,
  add,
  manage,
  settings,
  shortcuts,
}: {
  state?: State
  failed: boolean
  /** The first read of the app failed, for the `reason` given. */
  startFailed: boolean
  reason: string
  loading: boolean
  busy: boolean
  add: PlainOption[]
  manage: (a: Action) => void
  settings: () => void
  shortcuts: () => void
}) {
  const t = useTx()
  const active = state?.repos.find((r) => r.id === state.active)
  if (startFailed)
    return (
      <div className="start">
        {/* Its own element, so it fades in where the spinner was. */}
        <div key="failed" className="welcome welcome-failed" data-glass="thick">
          <Glass />
          <EmptyState
            error
            autoFocus
            title={<T>启动失败</T>}
            text={reason && <T>{headline(reason)}</T>}
            retry={() => manage({ op: 'load' })}
          />
        </div>
      </div>
    )
  if (loading && !failed)
    return (
      <div className="start">
        <div className="loading" data-glass="thick" role="status">
          <Glass />
          <span className="spinner" aria-hidden="true" />
          {active ? <T vars={{ name: active.name }}>{'正在读取 {name}…'}</T> : <T>正在启动…</T>}
        </div>
      </div>
    )
  const recent = byRecent(state?.repos ?? []).slice(0, 6)
  const noGit = !!state && !state.version
  return (
    <div className="start">
      <div className="welcome" data-glass="thick">
        <Glass />
        <div className="welcome-head" data-parallax>
          <WelcomeArt />
          <h1>
            <T>打开一个仓库开始</T>
          </h1>
          <p>
            <T>也可以把文件夹拖到窗口里</T>
          </p>
        </div>
        {noGit ? (
          <div className="welcome-state" data-tone="error" role="alert">
            <IconWarn aria-hidden="true" />
            <span>
              <T>未找到可用的 Git。请安装 Git for Windows，或在设置中指定 git.exe。</T>
            </span>
            <button className="secondary" onClick={settings}>
              <IconSettings />
              <T>配置 Git</T>
            </button>
          </div>
        ) : (
          failed &&
          active && (
            <div className="welcome-state" data-tone="error" role="alert">
              <IconWarn aria-hidden="true" />
              <span>
                <T vars={{ name: active.name }}>{'无法读取 {name}，请检查路径是否仍存在以及 Git 配置。'}</T>
              </span>
              <button className="secondary" onClick={() => manage({ op: 'locate', id: active.id })}>
                <T>重新定位</T>
              </button>
            </div>
          )
        )}
        <div className="welcome-cards">
          {cards.map(({ icon: Icon, title, text, key }, i) => (
            <button key={title} className={i ? undefined : 'welcome-main'} data-magnet data-spot onClick={add[i][1]} disabled={noGit || busy}>
              <Icon aria-hidden="true" />
              <strong>
                <T>{title}</T>
              </strong>
              <small>
                <T>{text}</T>
              </small>
              {key && <kbd>{key}</kbd>}
            </button>
          ))}
        </div>
        {recent.length > 0 && (
          <section className="welcome-recent">
            <h2>
              <T>最近的仓库</T>
            </h2>
            <div data-list>
              {recent.map((r) => (
                <button
                  key={r.id}
                  {...tip(r.path)}
                  disabled={busy}
                  onClick={() => manage({ op: 'visit', id: r.id })}
                >
                  {r.star ? <IconStar className="star" fill="currentColor" aria-label={t('已收藏')} /> : <IconRepo />}
                  <strong>{r.name}</strong>
                  <small>{r.path}</small>
                </button>
              ))}
            </div>
          </section>
        )}
        <div className="welcome-foot">
          <button onClick={shortcuts}>
            <IconKeyboard aria-hidden="true" />
            <T>快捷键</T>
            <kbd>{keyLabel('help')}</kbd>
          </button>
          <button onClick={settings}>
            <IconSettings aria-hidden="true" />
            <T>设置</T>
          </button>
        </div>
      </div>
    </div>
  )
}
