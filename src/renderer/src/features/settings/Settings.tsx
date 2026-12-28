import { type CSSProperties, type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import { useMorph } from '@/motion/morph'
import { type Icon, IconBrush, IconCommit, IconFolderOpen, IconGlobe, IconHelp, IconMinus, IconPlus, IconRefresh, IconSwap } from '@/icons'
import type { Action, Prefs, State } from '@shared/ipc'
import { accentColors } from '@shared/accents'
import { defaultPrefs } from '@shared/defaults'
import { T, useTx } from '@/lib/i18n'
import { Glide } from '@/ui/Glide'
import { Segmented } from '@/ui/Segmented'
import { Switch } from '@/ui/Switch'
import { Select } from '@/ui/Select'
import { tip } from '@/ui/Tooltip'

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed'
type SectionId = 'appearance' | 'language' | 'sync' | 'git' | 'about'

const fontMin = 12
const fontMax = 18
const fetchEvery = [
  { value: 0, label: '不自动获取' },
  { value: 5, label: '每 5 分钟' },
  { value: 15, label: '每 15 分钟' },
  { value: 30, label: '每 30 分钟' },
]
const accents: [Prefs['accent'], string, string][] = [
  ['mist', '晨雾', accentColors.mist],
  ['blue', '蓝', accentColors.blue],
  ['violet', '紫', accentColors.violet],
  ['green', '绿', accentColors.green],
  ['orange', '橙', accentColors.orange],
]
const backdrops: [Prefs['backdrop'], string][] = [
  ['mountains', '山雾'],
  ['lake', '湖面'],
  ['leaves', '窗光'],
  ['desktop', '透出桌面'],
  ['plain', '纯色'],
]
/** Radio order for the accent group: the presets, then the custom colour. */
const choices: Prefs['accent'][] = [...accents.map(([value]) => value), 'custom']
const sections: [SectionId, string, Icon][] = [
  ['appearance', '外观', IconBrush],
  ['language', '语言', IconGlobe],
  ['sync', '同步与通知', IconRefresh],
  ['git', 'Git', IconCommit],
  ['about', '关于', IconHelp],
]
/** Preferences that "restore defaults" resets: the ones this page edits. Layout widths, diff options and the language stay. */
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
  'backdrop',
  'edgeLight',
  'ambient',
  'closeAction',
  'undoKeep',
  'undoDays',
  'commitLint',
] as const satisfies readonly (keyof Prefs)[]
const resetValues = () => Object.fromEntries(resettable.map((key) => [key, defaultPrefs[key]])) as Partial<Prefs>
const arrowSteps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
/** Shown on the custom swatch while another accent is chosen: a hue ring, not a colour of its own. */
const hueRing = 'conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)'

/** A titled card of related rows within a section. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="settings-group">
      <h4>
        <T>{title}</T>
      </h4>
      <div className="settings-card">{children}</div>
    </div>
  )
}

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
  switchTheme: (theme: Prefs['theme']) => void
  switchAccent: (accent: Prefs['accent']) => void
  manage: (a: Action) => void
}) {
  const t = useTx()
  const morph = useMorph()
  // The navigation stays on the left; only the chosen section is shown on the right, and that pane scrolls on its own.
  const main = useRef<HTMLDivElement>(null)
  const radios = useRef<(HTMLButtonElement | null)[]>([])
  const colorInput = useRef<HTMLInputElement>(null)
  const [current, setCurrent] = useState<SectionId>(state.version ? 'appearance' : 'git')
  const [confirmReset, setConfirmReset] = useState(false)
  const statusText: Record<SaveState, string> = {
    idle: '',
    saving: '正在保存…',
    saved: '更改已自动保存',
    failed: '保存失败，已恢复为已保存的设置',
  }

  function open(id: SectionId) {
    setCurrent(id)
    if (main.current) main.current.scrollTop = 0
  }
  // Arrow keys move through the accent choices and apply the one reached, as for any radio group.
  function onAccentKey(e: KeyboardEvent<HTMLDivElement>) {
    const step = arrowSteps[e.key]
    const at = radios.current.indexOf(document.activeElement as HTMLButtonElement)
    if (!step || at < 0) return
    e.preventDefault()
    const next = (at + step + choices.length) % choices.length
    radios.current[next]?.focus()
    switchAccent(choices[next])
  }
  const tabIndexFor = (value: Prefs['accent']) => (prefs.accent === value ? 0 : -1)
  // Swapping keeps both languages: the secondary one becomes the primary, and the old primary follows it.
  // Off has no partner to swap with, so the button stays disabled then.
  const canSwap = prefs.secondaryLang !== 'off'
  const swapLanguages = () => {
    const { primaryLang, secondaryLang } = prefs
    if (secondaryLang === 'off') return
    save({ primaryLang: secondaryLang, secondaryLang: primaryLang })
  }

  return (
    <div className="settings">
      <aside className="settings-side">
        <Glide className="settings-nav" chosen="[aria-current='true']" role="navigation" aria-label={t('设置分类')}>
          {sections.map(([id, name, Glyph]) => (
            <button
              key={id}
              type="button"
              aria-current={current === id ? 'true' : undefined}
              aria-controls={`settings-${id}`}
              onClick={() => open(id)}
            >
              <Glyph aria-hidden="true" />
              <span>
                <T>{name}</T>
              </span>
            </button>
          ))}
        </Glide>
        <span className="settings-status" role="status">
          {statusText[saveState] && <T>{statusText[saveState]}</T>}
        </span>
      </aside>

      <div className="settings-body">
        {error && (
          <div ref={morph} className="settings-error selectable" role="alert">
            {error}
          </div>
        )}
        <div ref={main} className="pad settings-main">
          <section id="settings-appearance" hidden={current !== 'appearance'}>
            <h3>
              <T>外观</T>
            </h3>
            <Group title="主题与显示">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>主题</T>
                  </strong>
                  <small>
                    <T>跟随系统时随 Windows 深浅色自动切换</T>
                  </small>
                </div>
                <Segmented
                  label={t('外观')}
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
                  <strong>
                    <T>界面字号</T>
                  </strong>
                  <small>
                    <T>立即生效，也可按住 Ctrl 滚动滚轮调整</T>
                  </small>
                </div>
                <div className="stepper" role="group" aria-label={t('界面字号')}>
                  <button
                    type="button"
                    aria-label={t('减小字号')}
                    {...tip(t('减小字号'))}
                    disabled={prefs.font <= fontMin}
                    onClick={() => save({ font: prefs.font - 1 })}
                  >
                    <IconMinus aria-hidden="true" />
                  </button>
                  <output className="stepper-value" data-font-size={prefs.font}>
                    {prefs.font}px
                    {prefs.font === defaultPrefs.font && (
                      <small>
                        <T>默认</T>
                      </small>
                    )}
                  </output>
                  <button
                    type="button"
                    aria-label={t('增大字号')}
                    {...tip(t('增大字号'))}
                    disabled={prefs.font >= fontMax}
                    onClick={() => save({ font: prefs.font + 1 })}
                  >
                    <IconPlus aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>强调色</T>
                  </strong>
                  <small>
                    <T>按钮、选中项和焦点的颜色</T>
                  </small>
                </div>
                <div className="swatches" role="radiogroup" aria-label={t('强调色')} onKeyDown={onAccentKey}>
                  {accents.map(([value, label, color], i) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      ref={(el) => {
                        radios.current[i] = el
                      }}
                      aria-checked={prefs.accent === value}
                      aria-label={t(label)}
                      {...tip(t(label))}
                      tabIndex={tabIndexFor(value)}
                      style={{ '--swatch': color } as CSSProperties}
                      onClick={() => switchAccent(value)}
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
                      aria-label={t('自定义颜色')}
                      {...tip(t('自定义颜色（点击选择）'))}
                      tabIndex={tabIndexFor('custom')}
                      className="swatch-custom"
                      style={
                        {
                          '--swatch': prefs.accentColor,
                          background: prefs.accent === 'custom' ? prefs.accentColor : hueRing,
                        } as CSSProperties
                      }
                      // Keyboard path: Enter or Space opens the picker. Pointer clicks reach the overlay input below.
                      onClick={() => {
                        if (prefs.accent !== 'custom') switchAccent('custom')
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
                  <strong>
                    <T>界面密度</T>
                  </strong>
                  <small>
                    <T>紧凑模式下列表行和差异行更矮，可同时看到更多内容</T>
                  </small>
                </div>
                <Segmented
                  label={t('界面密度')}
                  value={prefs.density}
                  onChange={(density) => save({ density })}
                  options={[
                    ['comfortable', '舒适'],
                    ['compact', '紧凑'],
                  ]}
                />
              </div>
            </Group>
            <Group title="布局与背景">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>历史布局</T>
                  </strong>
                  <small>
                    <T>提交列表与详情的排列方式，也可在历史的“显示与跳转”中切换</T>
                  </small>
                </div>
                <Segmented
                  label={t('历史布局')}
                  value={prefs.historyLayout}
                  onChange={(historyLayout) => save({ historyLayout })}
                  options={[
                    ['bottom', '上下'],
                    ['right', '左右'],
                  ]}
                />
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>背景</T>
                  </strong>
                  <small>
                    <T>
                      {state.desktopSupported ? '玻璃后面的画面；“透出桌面”会显示虚化的桌面' : '玻璃后面的画面；“透出桌面”需要 Windows 11'}
                    </T>
                  </small>
                </div>
                <div className="backdrops" role="group" aria-label={t('背景')}>
                  {backdrops.map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      data-picture={value}
                      aria-pressed={prefs.backdrop === value}
                      disabled={value === 'desktop' && !state.desktopSupported}
                      onClick={() => save({ backdrop: value })}
                    >
                      <i aria-hidden="true" />
                      <T>{label}</T>
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>边缘高光</T>
                  </strong>
                  <small id="edge-hint">
                    <T>指针移动时，玻璃边缘的柔光缓慢跟随</T>
                  </small>
                </div>
                <Switch label={t('边缘高光')} checked={prefs.edgeLight} describedBy="edge-hint" onChange={(edgeLight) => save({ edgeLight })} />
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>常驻动效</T>
                  </strong>
                  <small id="ambient-hint">
                    <T>没有操作时的装饰动画：雾气、按钮里的水位、分支心跳线、热力图和历史图谱</T>
                  </small>
                </div>
                <Switch label={t('常驻动效')} checked={prefs.ambient} describedBy="ambient-hint" onChange={(ambient) => save({ ambient })} />
              </div>
            </Group>
            <Group title="窗口行为">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>关闭窗口时</T>
                  </strong>
                  <small>
                    <T>收到托盘后，应用继续在后台运行，可从托盘退出</T>
                  </small>
                </div>
                <Segmented
                  label={t('关闭窗口时')}
                  value={prefs.closeAction}
                  onChange={(closeAction) => save({ closeAction })}
                  options={[
                    ['ask', <T>每次询问</T>],
                    ['tray', <T>收到托盘</T>],
                    ['quit', <T>退出应用</T>],
                  ]}
                />
              </div>
            </Group>
          </section>

          <section id="settings-language" hidden={current !== 'language'}>
            <h3>
              <T>语言</T>
            </h3>
            <div className="settings-card">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>主语言</T>
                  </strong>
                  <small>
                    <T>界面文字以主语言为准，副语言以较淡的字色显示在其后</T>
                  </small>
                </div>
                <Segmented
                  label={t('主语言')}
                  value={prefs.primaryLang}
                  onChange={(primaryLang) => save({ primaryLang })}
                  options={[
                    ['zh', '中文'],
                    ['en', 'English'],
                  ]}
                />
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>副语言</T>
                  </strong>
                  <small>
                    <T>关闭后只显示主语言</T>
                  </small>
                </div>
                <div className="settings-actions">
                  <Select
                    label={t('副语言')}
                    value={prefs.secondaryLang}
                    onChange={(secondaryLang) => save({ secondaryLang })}
                    options={[
                      { value: 'off', label: '不显示' },
                      { value: 'zh', label: '中文' },
                      { value: 'en', label: 'English' },
                    ]}
                  />
                  <button type="button" className="secondary" disabled={!canSwap} onClick={swapLanguages}>
                    <IconSwap />
                    <T>互换主副语言</T>
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section id="settings-sync" hidden={current !== 'sync'}>
            <h3>
              <T>同步与通知</T>
            </h3>
            <Group title="获取与拉取">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>自动 Fetch</T>
                  </strong>
                  <small>
                    <T>定时获取远程更新，不修改工作区</T>
                  </small>
                </div>
                <Select
                  label={t('自动 Fetch')}
                  value={prefs.autoFetch}
                  onChange={(autoFetch) => save({ autoFetch })}
                  options={fetchEvery}
                />
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>自动 Fetch 范围</T>
                  </strong>
                  <small id="fetch-scope-hint">
                    <T>
                      {prefs.autoFetch
                        ? '所有仓库时按队列进行，同时最多 4 个仓库访问网络；失败会记在日志和仓库总览里'
                        : '开启上方的自动 Fetch 后生效'}
                    </T>
                  </small>
                </div>
                <Segmented
                  label={t('自动 Fetch 范围')}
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
                  <strong>
                    <T>Pull 方式</T>
                  </strong>
                  <small>
                    <T>
                      {prefs.pullMode === 'ff'
                        ? '只在能快进时更新，分叉时停下让你决定，最安全'
                        : prefs.pullMode === 'merge'
                          ? '分叉时生成一个合并提交'
                          : '分叉时把本地提交变基到远程之上，有冲突会停在变基中'}
                    </T>
                  </small>
                </div>
                <Segmented
                  label={t('Pull 方式')}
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
                  <strong id="prune-name">
                    <T>Fetch 时清理远程分支</T>
                  </strong>
                  <small id="prune-hint">
                    <T>移除远程已删除分支的本地引用（--prune），不会删除你的本地分支</T>
                  </small>
                </div>
                <Switch
                  label={t('Fetch 时清理远程分支')}
                  checked={prefs.prune}
                  describedBy="prune-hint"
                  onChange={(prune) => save({ prune })}
                />
              </div>
            </Group>
            <Group title="通知">
              <div className="settings-row">
                <div className="settings-text">
                  <strong id="notify-name">
                    <T>长任务完成提醒</T>
                  </strong>
                  <small id="notify-hint">
                    <T>窗口不在前台时，耗时超过 3 秒的任务完成后闪烁任务栏并弹出系统通知</T>
                  </small>
                </div>
                <Switch
                  label={t('长任务完成提醒')}
                  checked={prefs.notify}
                  describedBy="notify-hint"
                  onChange={(notify) => save({ notify })}
                />
              </div>
            </Group>
          </section>

          <section id="settings-git" hidden={current !== 'git'}>
            <h3>Git</h3>
            <Group title="程序">
              <div className="settings-row settings-git">
                <div className="settings-text">
                  <strong>
                    <T>Git 可执行文件</T>
                  </strong>
                  {state.git ? (
                    <code className="selectable" {...tip(state.git)}>
                      {state.git}
                    </code>
                  ) : (
                    <small>
                      <T>当前使用系统 PATH 中的 git</T>
                    </small>
                  )}
                  <small className={state.version ? 'selectable' : 'settings-warn'}>
                    {state.version || state.warning}
                  </small>
                </div>
                <div className="settings-actions">
                  {state.git && (
                    <button className="secondary" onClick={() => manage({ op: 'resetGit' })}>
                      <T>使用系统 Git</T>
                    </button>
                  )}
                  <button className="secondary" onClick={() => manage({ op: 'chooseGit' })}>
                    <T>选择程序…</T>
                  </button>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>外部编辑器</T>
                  </strong>
                  {state.editor ? (
                    <code className="selectable" {...tip(state.editor)}>
                      {state.editor}
                    </code>
                  ) : (
                    <small>
                      <T>尚未选择，第一次用外部编辑器打开文件时会询问</T>
                    </small>
                  )}
                </div>
                <div className="settings-actions">
                  {state.editor && (
                    <button className="secondary" onClick={() => manage({ op: 'resetEditor' })}>
                      <T>清除</T>
                    </button>
                  )}
                  <button className="secondary" onClick={() => manage({ op: 'chooseEditor' })}>
                    <T>选择编辑器…</T>
                  </button>
                </div>
              </div>
            </Group>
            <Group title="历史与提交">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>操作记录与找回</T>
                  </strong>
                  <small>
                    <T>整理提交、重置、切换分支等操作和丢弃的更改会记在每个仓库里，可在历史中撤销或恢复；记录存放在仓库的 refs/nova 下，不会被推送</T>
                  </small>
                </div>
                <div className="settings-actions">
                  <Select
                    label={t('保留条数')}
                    value={prefs.undoKeep}
                    options={[20, 50, 100, 200, 500].map((value) => ({ value, label: t('最近 {count} 条', { count: value }) }))}
                    onChange={(undoKeep) => save({ undoKeep })}
                  />
                  <Select
                    label={t('保留天数')}
                    value={prefs.undoDays}
                    options={[7, 30, 90, 365].map((value) => ({ value, label: t('{days} 天内', { days: value }) }))}
                    onChange={(undoDays) => save({ undoDays })}
                  />
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong id="lint-name">
                    <T>提交说明规范提示</T>
                  </strong>
                  <small id="lint-hint">
                    <T>按 Conventional Commits 提示摘要前缀（feat、fix 等），只提示不拦截</T>
                  </small>
                </div>
                <Switch
                  label={t('提交说明规范提示')}
                  checked={prefs.commitLint}
                  describedBy="lint-hint"
                  onChange={(commitLint) => save({ commitLint })}
                />
              </div>
            </Group>
          </section>

          <section id="settings-about" hidden={current !== 'about'}>
            <h3>
              <T>关于</T>
            </h3>
            <Group title="版本与诊断">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>应用版本</T>
                  </strong>
                  <small><T>Nova-Git 助手</T></small>
                </div>
                <code className="selectable">{state.appVersion}</code>
              </div>
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>诊断日志</T>
                  </strong>
                  <small>
                    <T>未捕获的错误只写入本机日志文件，不会上传</T>
                  </small>
                </div>
                <button className="secondary" onClick={() => manage({ op: 'openLogs' })}>
                  <IconFolderOpen />
                  <T>打开日志目录</T>
                </button>
              </div>
            </Group>
            <Group title="重置">
              <div className="settings-row">
                <div className="settings-text">
                  <strong>
                    <T>恢复默认设置</T>
                  </strong>
                  <small>
                    <T>外观和同步设置恢复为默认值；仓库与 Git 配置不受影响</T>
                  </small>
                </div>
                {confirmReset ? (
                  <div className="settings-actions">
                    <button className="secondary" onClick={() => setConfirmReset(false)}>
                      <T>取消</T>
                    </button>
                    <button
                      className="primary"
                      onClick={() => {
                        save(resetValues())
                        setConfirmReset(false)
                      }}
                    >
                      <T>确认重置</T>
                    </button>
                  </div>
                ) : (
                  <button className="secondary" onClick={() => setConfirmReset(true)}>
                    <T>重置设置</T>
                  </button>
                )}
              </div>
            </Group>
          </section>
        </div>
      </div>
    </div>
  )
}
