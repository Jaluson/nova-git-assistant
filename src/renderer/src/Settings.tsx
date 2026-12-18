import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { FolderOpen, Minus, Plus } from 'lucide-react'
import type { Action, Prefs, State } from '../../shared/ipc'
import { defaultPrefs } from '../../shared/defaults'
import { Segmented, Select, Switch } from './components'
import { duration } from './motion'

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed'
type SectionId = 'appearance' | 'sync' | 'git' | 'about'

const fontMin = 12
const fontMax = 18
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
/** Radio order for the accent group: the presets, then the custom colour. */
const choices: Prefs['accent'][] = [...accents.map(([value]) => value), 'custom']
const sections: [SectionId, string][] = [
  ['appearance', '外观'],
  ['sync', '同步与通知'],
  ['git', 'Git'],
  ['about', '关于'],
]
const statusText: Record<SaveState, string> = {
  idle: '',
  saving: '正在保存…',
  saved: '更改已自动保存',
  failed: '保存失败，已恢复为已保存的设置',
}
/** Preferences that "restore defaults" resets: the ones this page edits. Layout widths and diff options stay. */
const resettable = [
  'theme',
  'font',
  'accent',
  'accentColor',
  'density',
  'autoFetch',
  'fetchScope',
  'pullMode',
  'prune',
  'notify',
  'mica',
] as const satisfies readonly (keyof Prefs)[]
const resetValues = () => Object.fromEntries(resettable.map((key) => [key, defaultPrefs[key]])) as Partial<Prefs>
const arrowSteps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
/** Shown on the custom swatch while another accent is chosen: a hue ring, not a colour of its own. */
const hueRing = 'conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)'

export function Settings({
  state,
  prefs,
  error,
  saveState,
  save,
  switchTheme,
  switchAccent,
  manage,
}: {
  state: State
  prefs: Prefs
  error: string
  saveState: SaveState
  save: (p: Partial<Prefs>) => void
  switchTheme: (theme: Prefs['theme'], from: HTMLElement) => void
  switchAccent: (accent: Prefs['accent'], from: HTMLElement) => void
  manage: (a: Action) => void
}) {
  // The root is the scroll container: the navigation and status stay pinned while sections scroll.
  const root = useRef<HTMLDivElement>(null)
  const radios = useRef<(HTMLButtonElement | null)[]>([])
  const colorInput = useRef<HTMLInputElement>(null)
  const [current, setCurrent] = useState<SectionId>('appearance')
  const [confirmReset, setConfirmReset] = useState(false)

  function jump(id: SectionId) {
    root.current?.querySelector<HTMLElement>(`#settings-${id}`)?.scrollIntoView({
      block: 'start',
      behavior: duration(200) ? 'smooth' : 'auto',
    })
    setCurrent(id)
  }
  // The last section whose heading has reached the top of the list is the current one.
  function spy() {
    const box = root.current!
    const line = box.getBoundingClientRect().top + 72
    let next: SectionId = 'appearance'
    for (const [id] of sections) {
      const el = box.querySelector<HTMLElement>(`#settings-${id}`)
      if (el && el.getBoundingClientRect().top <= line) next = id
    }
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) next = 'about'
    setCurrent(next)
  }
  // Arrow keys move through the accent choices and apply the one reached, as for any radio group.
  function onAccentKey(e: KeyboardEvent<HTMLDivElement>) {
    const step = arrowSteps[e.key]
    const at = radios.current.indexOf(document.activeElement as HTMLButtonElement)
    if (!step || at < 0) return
    e.preventDefault()
    const next = (at + step + choices.length) % choices.length
    radios.current[next]?.focus()
    switchAccent(choices[next], radios.current[next]!)
  }
  const tabIndexFor = (value: Prefs['accent']) => (prefs.accent === value ? 0 : -1)

  return (
    <div ref={root} className="pad settings" onScroll={spy}>
      <div className="settings-top">
        {error && (
          <div className="settings-error selectable" role="alert">
            {error}
          </div>
        )}
        <div className="settings-nav-row">
          <nav className="settings-nav" aria-label="设置分类">
            {sections.map(([id, name]) => (
              <button key={id} type="button" aria-current={current === id ? 'true' : undefined} onClick={() => jump(id)}>
                {name}
              </button>
            ))}
          </nav>
          <span className="settings-status" role="status">
            {statusText[saveState]}
          </span>
        </div>
      </div>

      <section id="settings-appearance">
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
              <small>立即生效，也可按住 Ctrl 滚动滚轮调整</small>
            </div>
            <div className="stepper" role="group" aria-label="界面字号">
              <button
                type="button"
                aria-label="减小字号"
                title="减小字号"
                disabled={prefs.font <= fontMin}
                onClick={() => save({ font: prefs.font - 1 })}
              >
                <Minus aria-hidden="true" />
              </button>
              <output className="stepper-value" data-font-size={prefs.font}>
                {prefs.font}px
                {prefs.font === defaultPrefs.font && <small>默认</small>}
              </output>
              <button
                type="button"
                aria-label="增大字号"
                title="增大字号"
                disabled={prefs.font >= fontMax}
                onClick={() => save({ font: prefs.font + 1 })}
              >
                <Plus aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>强调色</strong>
              <small>按钮、选中项和焦点的颜色</small>
            </div>
            <div className="swatches" role="radiogroup" aria-label="强调色" onKeyDown={onAccentKey}>
              {accents.map(([value, label, color], i) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  ref={(el) => {
                    radios.current[i] = el
                  }}
                  aria-checked={prefs.accent === value}
                  aria-label={label}
                  title={label}
                  tabIndex={tabIndexFor(value)}
                  style={{ '--swatch': color } as CSSProperties}
                  onClick={(e) => switchAccent(value, e.currentTarget)}
                />
              ))}
              <span className="swatch-wrap">
                <button
                  type="button"
                  role="radio"
                  ref={(el) => {
                    radios.current[accents.length] = el
                  }}
                  aria-checked={prefs.accent === 'custom'}
                  aria-label="自定义颜色"
                  title="自定义颜色（点击选择）"
                  tabIndex={tabIndexFor('custom')}
                  className="swatch-custom"
                  style={
                    {
                      '--swatch': prefs.accentColor,
                      background: prefs.accent === 'custom' ? prefs.accentColor : hueRing,
                    } as CSSProperties
                  }
                  // Keyboard path: Enter or Space opens the picker. Pointer clicks reach the overlay input below.
                  onClick={(e) => {
                    if (prefs.accent !== 'custom') switchAccent('custom', e.currentTarget)
                    colorInput.current?.showPicker()
                  }}
                />
                <input
                  ref={colorInput}
                  type="color"
                  className="swatch-input"
                  tabIndex={-1}
                  aria-hidden="true"
                  value={prefs.accentColor}
                  onChange={(e) => save({ accent: 'custom', accentColor: e.target.value })}
                />
              </span>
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
              <strong id="mica-name">Windows 11 云母材质</strong>
              <small id="mica-hint">
                {state.micaSupported ? '标题栏与侧栏带有桌面壁纸的柔和透色' : '需要 Windows 11，当前系统不支持，此设置不生效'}
              </small>
            </div>
            <Switch
              label="Windows 11 云母材质"
              checked={state.micaSupported && prefs.mica}
              disabled={!state.micaSupported}
              describedBy="mica-hint"
              onChange={(mica) => save({ mica })}
            />
          </div>
        </div>
      </section>

      <section id="settings-sync">
        <h3>同步与通知</h3>
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-text">
              <strong>自动 Fetch</strong>
              <small>定时获取远程更新，不修改工作区</small>
            </div>
            <Select label="自动 Fetch" value={prefs.autoFetch} onChange={(autoFetch) => save({ autoFetch })} options={fetchEvery} />
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong>自动 Fetch 范围</strong>
              <small id="fetch-scope-hint">
                {prefs.autoFetch
                  ? '所有仓库时按队列进行，同时最多 4 个仓库访问网络；失败会记在日志和仓库总览里'
                  : '开启上方的自动 Fetch 后生效'}
              </small>
            </div>
            <Segmented
              label="自动 Fetch 范围"
              value={prefs.fetchScope}
              disabled={!prefs.autoFetch}
              onChange={(fetchScope) => save({ fetchScope })}
              options={[
                ['current', '当前仓库'],
                ['all', '所有仓库'],
              ]}
            />
          </div>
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
              <strong id="prune-name">Fetch 时清理远程分支</strong>
              <small id="prune-hint">移除远程已删除分支的本地引用（--prune），不会删除你的本地分支</small>
            </div>
            <Switch label="Fetch 时清理远程分支" checked={prefs.prune} describedBy="prune-hint" onChange={(prune) => save({ prune })} />
          </div>
          <div className="settings-row">
            <div className="settings-text">
              <strong id="notify-name">长任务完成提醒</strong>
              <small id="notify-hint">窗口不在前台时，耗时超过 3 秒的任务完成后闪烁任务栏并弹出系统通知</small>
            </div>
            <Switch label="长任务完成提醒" checked={prefs.notify} describedBy="notify-hint" onChange={(notify) => save({ notify })} />
          </div>
        </div>
      </section>

      <section id="settings-git">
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
                <small>当前使用系统 PATH 中的 git</small>
              )}
              <small className={state.version ? 'selectable' : 'settings-warn'}>{state.version || state.warning}</small>
            </div>
            <div className="settings-actions">
              {state.git && (
                <button className="secondary" onClick={() => manage({ op: 'resetGit' })}>
                  使用系统 Git
                </button>
              )}
              <button className="secondary" onClick={() => manage({ op: 'chooseGit' })}>
                选择程序…
              </button>
            </div>
          </div>
        </div>
      </section>

      <section id="settings-about">
        <h3>关于</h3>
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-text">
              <strong>应用版本</strong>
              <small>Nova-Git 助手</small>
            </div>
            <code className="selectable">{state.appVersion}</code>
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
          <div className="settings-row">
            <div className="settings-text">
              <strong>恢复默认设置</strong>
              <small>外观和同步设置恢复为默认值；仓库与 Git 配置不受影响</small>
            </div>
            {confirmReset ? (
              <div className="settings-actions">
                <button className="secondary" onClick={() => setConfirmReset(false)}>
                  取消
                </button>
                <button
                  className="primary"
                  onClick={() => {
                    save(resetValues())
                    setConfirmReset(false)
                  }}
                >
                  确认重置
                </button>
              </div>
            ) : (
              <button className="secondary" onClick={() => setConfirmReset(true)}>
                重置设置
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
