import type { CSSProperties } from 'react'
import { FolderOpen } from 'lucide-react'
import type { Action, Prefs, State } from '../../shared/ipc'
import { Segmented, Select } from './components'
import { accentVars } from './accent'

const fontSizes = [12, 13, 14, 15, 16, 17, 18].map((n) => ({
  value: n,
  label: n + 'px',
  tag: n === 13 ? '默认' : undefined,
}))
const fetchEvery = [
  { value: 0, label: '关闭' },
  { value: 5, label: '每 5 分钟' },
  { value: 15, label: '每 15 分钟' },
  { value: 30, label: '每 30 分钟' },
]
const accents: [Prefs['accent'], string, string][] = [
  ['violet', '紫', '#6d5dfc'],
  ['blue', '蓝', '#2563eb'],
  ['green', '绿', '#16825d'],
  ['orange', '橙', '#c2410c'],
]
const onOff = [
  ['on', '开'],
  ['off', '关'],
] as const

export function Settings({
  state,
  prefs,
  error,
  save,
  switchTheme,
  switchAccent,
  manage,
}: {
  state: State
  prefs: Prefs
  error: string
  save: (p: Partial<Prefs>) => void
  switchTheme: (theme: Prefs['theme'], from: HTMLElement) => void
  switchAccent: (accent: Prefs['accent'], from: HTMLElement) => void
  manage: (a: Action) => void
}) {
  return (
    <div className="pad settings">
      <section>
        <h3>外观</h3>
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-text">
              <strong>主题</strong>
              <small>跟随系统时随 Windows 深浅色自动切换</small>
            </div>
            <Segmented
              label="外观"
              value={prefs.theme}
              onChange={switchTheme}
              options={[
                ['system', '跟随系统'],
                ['light', '浅色'],
                ['dark', '深色'],
              ]}
            />
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>界面字号</strong>
              <small>调整整个界面的文字大小，也可按住 Ctrl 滚动滚轮</small>
            </div>
            <Select
              label="界面字号"
              value={prefs.font}
              onChange={(font) => save({ font })}
              onPreview={(font) => {
                document.documentElement.style.fontSize = (font ?? prefs.font) + 'px'
              }}
              options={fontSizes}
            />
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>强调色</strong>
              <small>按钮、选中项和焦点的颜色；自定义颜色会自动选择清晰的文字色</small>
            </div>
            <div className="swatches" role="radiogroup" aria-label="强调色">
              {accents.map(([value, label, color]) => (
                <button
                  key={value}
                  role="radio"
                  aria-checked={prefs.accent === value}
                  aria-label={label}
                  title={label}
                  style={{ '--swatch': color } as CSSProperties}
                  onClick={(e) => switchAccent(value, e.currentTarget)}
                />
              ))}
              <label
                className="swatch-custom"
                role="radio"
                aria-checked={prefs.accent === 'custom'}
                title="自定义颜色"
                style={{ '--swatch': prefs.accentColor, ...accentVars(prefs.accentColor) } as CSSProperties}
              >
                <input
                  type="color"
                  aria-label="自定义强调色"
                  value={prefs.accentColor}
                  onChange={(e) => save({ accent: 'custom', accentColor: e.target.value })}
                />
              </label>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>界面密度</strong>
              <small>紧凑模式下列表行和差异行更矮，可同时看到更多内容</small>
            </div>
            <Segmented
              label="界面密度"
              value={prefs.density}
              onChange={(density) => save({ density })}
              options={[
                ['comfortable', '舒适'],
                ['compact', '紧凑'],
              ]}
            />
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>Windows 11 云母材质</strong>
              <small>标题栏与侧栏带有桌面壁纸的柔和透色；不支持的系统上无效果</small>
            </div>
            <Segmented
              label="云母材质"
              value={prefs.mica ? 'on' : 'off'}
              onChange={(v) => save({ mica: v === 'on' })}
              options={onOff}
            />
          </div>
        </div>
      </section>
      <section>
        <h3>同步与通知</h3>
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-text">
              <strong>自动 Fetch</strong>
              <small>定时获取远程更新，不修改工作区</small>
            </div>
            <Select label="自动 Fetch" value={prefs.autoFetch} onChange={(autoFetch) => save({ autoFetch })} options={fetchEvery} />
          </div>
          {!!prefs.autoFetch && (
            <div className="settings-row">
              <div className="settings-text">
                <strong>自动 Fetch 范围</strong>
                <small>所有仓库时按队列进行，同时最多 4 个仓库访问网络；失败会记在日志和仓库总览里</small>
              </div>
              <Segmented
                label="自动 Fetch 范围"
                value={prefs.fetchScope}
                onChange={(fetchScope) => save({ fetchScope })}
                options={[
                  ['current', '当前仓库'],
                  ['all', '所有仓库'],
                ]}
              />
            </div>
          )}
          <div className="settings-row">
            <div className="settings-text">
              <strong>Pull 方式</strong>
              <small>
                {prefs.pullMode === 'ff'
                  ? '只在能快进时更新，分叉时停下让你决定，最安全'
                  : prefs.pullMode === 'merge'
                    ? '分叉时生成一个合并提交'
                    : '分叉时把本地提交变基到远程之上，有冲突会停在变基中'}
              </small>
            </div>
            <Segmented
              label="Pull 方式"
              value={prefs.pullMode}
              onChange={(pullMode) => save({ pullMode })}
              options={[
                ['ff', '仅快进'],
                ['merge', '合并'],
                ['rebase', '变基'],
              ]}
            />
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>Fetch 时清理远程分支</strong>
              <small>移除远程已删除分支的本地引用（--prune），不会删除你的本地分支</small>
            </div>
            <Segmented
              label="Fetch 时清理"
              value={prefs.prune ? 'on' : 'off'}
              onChange={(v) => save({ prune: v === 'on' })}
              options={onOff}
            />
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>长任务完成提醒</strong>
              <small>窗口不在前台时，耗时超过 3 秒的任务完成后闪烁任务栏并弹出系统通知</small>
            </div>
            <Segmented
              label="完成提醒"
              value={prefs.notify ? 'on' : 'off'}
              onChange={(v) => save({ notify: v === 'on' })}
              options={onOff}
            />
          </div>
        </div>
      </section>
      <section>
        <h3>Git</h3>
        <div className="settings-card">
          <div className="settings-row settings-git">
            <div className="settings-text">
              <strong>Git 可执行文件</strong>
              {state.git ? (
                <code className="selectable" title={state.git}>
                  {state.git}
                </code>
              ) : (
                <small>使用系统 PATH 中的 git</small>
              )}
              <small className={state.version ? undefined : 'settings-warn'}>{state.version || state.warning}</small>
            </div>
            <div className="settings-actions">
              <button
                className="secondary"
                disabled={!state.git}
                title={state.git ? '改回系统 PATH 中的 git' : '当前已在使用系统 Git'}
                onClick={() => manage({ op: 'resetGit' })}
              >
                使用系统 Git
              </button>
              <button className="secondary" onClick={() => manage({ op: 'chooseGit' })}>
                选择程序…
              </button>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>诊断日志</strong>
              <small>未捕获的错误只写入本机日志文件，不会上传</small>
            </div>
            <button className="secondary" onClick={() => manage({ op: 'openLogs' })}>
              <FolderOpen />
              打开日志目录
            </button>
          </div>
        </div>
        {error && (
          <div className="settings-error selectable" role="alert">
            {error}
          </div>
        )}
      </section>
    </div>
  )
}
