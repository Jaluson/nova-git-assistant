import type { CSSProperties } from 'react'
import { FolderGit2, FolderOpen, FolderPlus, GitFork, Keyboard, Settings, Star, TriangleAlert } from 'lucide-react'
import { byRecent } from '../../shared/repos'
import type { Action, State } from '../../shared/ipc'
import type { PlainOption } from './components'
import { keyLabel } from './shortcuts'
import { T, useTx } from './i18n'
import appIcon from './assets/app-icon.png'

export function Logo() {
  return (
    <span className="logo" aria-hidden="true">
      <img src={appIcon} alt="" draggable={false} />
    </span>
  )
}

const cards = [
  { icon: FolderOpen, title: '打开仓库', text: '添加本机已有的 Git 仓库根目录。', key: keyLabel('open') },
  { icon: FolderPlus, title: '初始化仓库', text: '把一个普通目录变成新的 Git 仓库。' },
  { icon: GitFork, title: '克隆仓库', text: '从 HTTPS、SSH 或本地地址复制到空目录。' },
]

export function Welcome({
  state,
  failed,
  loading,
  busy,
  add,
  manage,
  settings,
  shortcuts,
}: {
  state?: State
  failed: boolean
  loading: boolean
  busy: boolean
  add: PlainOption[]
  manage: (a: Action) => void
  settings: () => void
  shortcuts: () => void
}) {
  const t = useTx()
  const active = state?.repos.find((r) => r.id === state.active)
  if (loading && !failed)
    return (
      <div className="start">
        <div className="loading" role="status">
          <span className="spinner" aria-hidden="true" />
          {active ? <T vars={{ name: active.name }}>{'正在读取 {name}…'}</T> : <T>正在启动…</T>}
        </div>
      </div>
    )
  const recent = byRecent(state?.repos ?? []).slice(0, 6)
  const noGit = !!state && !state.version
  return (
    <div className="start">
      <div className="welcome">
        <div className="welcome-head">
          <Logo />
          <div>
            <h1>Nova-Git 助手</h1>
            <p>
              <T>本地优先的 Git 工作台，使用系统安装的 Git。</T>
            </p>
          </div>
        </div>
        {noGit ? (
          <div className="welcome-state" data-tone="error" role="alert">
            <TriangleAlert aria-hidden="true" />
            <span>
              <T>未找到可用的 Git。请安装 Git for Windows，或在设置中指定 git.exe。</T>
            </span>
            <button className="secondary" onClick={settings}>
              <Settings />
              <T>配置 Git</T>
            </button>
          </div>
        ) : (
          failed &&
          active && (
            <div className="welcome-state" data-tone="error" role="alert">
              <TriangleAlert aria-hidden="true" />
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
            <button key={title} onClick={add[i][1]} disabled={noGit || busy}>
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
              {recent.map((r, i) => (
                <button
                  key={r.id}
                  title={r.path}
                  style={{ '--i': Math.min(i, 8) } as CSSProperties}
                  disabled={busy}
                  onClick={() => manage({ op: 'visit', id: r.id })}
                >
                  {r.star ? <Star className="star" fill="currentColor" aria-label={t('已收藏')} /> : <FolderGit2 />}
                  <strong>{r.name}</strong>
                  <small>{r.path}</small>
                </button>
              ))}
            </div>
          </section>
        )}
        <div className="welcome-foot">
          <Keyboard aria-hidden="true" />
          <span>
            <T>按</T> <kbd>{keyLabel('help')}</kbd> <T>查看全部快捷键</T>
          </span>
          <span className="spacer" />
          <button onClick={shortcuts}>
            <T>快捷键</T>
          </button>
          <button onClick={settings}>
            <T>设置</T>
          </button>
        </div>
      </div>
    </div>
  )
}
