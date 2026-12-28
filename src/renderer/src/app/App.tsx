import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { IconBranch, IconBranchPlus, IconFetch, IconFolderOpen, IconFolderPlus, IconSearch } from '@/icons'
import { defaultLangPrefs, type LangPrefs, tx, type Vars } from '@shared/i18n'
import type { Prefs, Repo, Status } from '@shared/ipc'
import { byRecent } from '@shared/repos'
import { setDateLocale } from '@/lib/format'
import { LangProvider } from '@/lib/i18n'
import { writeStored } from '@/lib/persist'
import { keyLabel, useShortcuts } from '@/lib/shortcuts'
import { flyTo } from '@/motion/fly'
import { hastenAmbient } from '@/motion/hasten'
import { Stage } from '@/motion/Stage'
import { Dialog, type Form, Prompt } from '@/ui/Dialog'
import { grouped, Menu, menuAt, menuFrom, menuOn, type Option, type Options, type PlainOption, type Popup } from '@/ui/Menu'
import { Scene } from '@/ui/Glass'
import { Toasts } from '@/ui/Toast'
import { TooltipHost } from '@/ui/Tooltip'
import type { View } from '@/git/context'
import { branchPrompt, switchBranch } from '@/git/prompts/branch'
import { groupPrompt } from '@/git/prompts/group'
import { urlHint } from '@/git/prompts/remote'
import { stashPrompt } from '@/git/prompts/stash'
import { Ui } from '@/git/services'
import { unpushedTags, useTagRemotes } from '@/git/useTagRemotes'
import { Compare } from '@/features/compare'
import { sidebarDropProps } from '@/features/history'
import { MergePicker } from '@/features/merge'
import { Overview, ScanDialog } from '@/features/overview'
import { Palette } from '@/features/palette'
import { RepoSwitcher, type SwitcherAction, type SwitcherAnchor } from '@/features/repo-switcher'
import { Settings } from '@/features/settings'
import { Sidebar } from '@/features/sidebar'
import { StashView } from '@/features/stash'
import { TaskCenter, useTasks } from '@/features/tasks'
import { Welcome } from '@/features/welcome'
import { hasUnsaved } from '@/git/unsaved'
import { planBatch } from '@shared/batch'
import { Ask } from './Ask'
import { api } from './bridge'
import { copyText } from './copyText'
import { ErrorBar } from './ErrorBar'
import { useAsk } from './hooks/useAsk'
import { useAutoFetch } from './hooks/useAutoFetch'
import { useBatch } from './hooks/useBatch'
import { useDrop } from './hooks/useDrop'
import { pullHints, useGitWrite } from './hooks/useGitWrite'
import { useMergeRun } from './hooks/useMergeRun'
import { useNotices } from './hooks/useNotices'
import { usePrefs } from './hooks/usePrefs'
import { useRepoSessions } from './hooks/useRepoSessions'
import { useWorking } from './hooks/useWorking'
import { useZoom } from './hooks/useZoom'
import { paletteCommands } from './paletteCommands'
import { LogPanel, ShortcutList } from './Panels'
import { SidePane } from './SidePane'
import { StatusBar } from './StatusBar'
import type { TabMark } from './TabStrip'
import { TitleBar } from './TitleBar'
import { Toolbar } from './Toolbar'
import { Workspace } from './Workspace'

/** Asks the open diff or file list to move; see WorkspaceDiff and History. */
const nav = (kind: 'file' | 'hunk', step: number) =>
  dispatchEvent(new CustomEvent('nova:nav', { detail: { kind, step } }))

/** What a tab was left showing. Each repository has its own, so going from one to another changes neither. */
type Place = {
  view: View
  comparing?: { base: string; heads: string[] }
  /** Branches the history is limited to, when it was opened from a multi-selection. */
  historyScope?: string[]
  /** A commit the history should select once it opens; a new object each time, so asking again works. */
  historyReveal?: { hash: string }
}
const start: Place = { view: 'changes' }
/** Repositories whose page stays in memory as it was left, besides those with unsaved work. The others start again from what is saved of them. */
const KEPT = 4

/** Puts the window together: what is open, and which parts of the app show it. */
export function App() {
  const [popup, menu] = useState<Popup>(),
    [form, prompt] = useState<Form>(),
    [modal, show] = useState(''),
    [palette, setPalette] = useState(false),
    [switcher, openSwitcher] = useState<SwitcherAnchor>(),
    [overview, setOverview] = useState(false),
    [places, setPlaces] = useState<Record<string, Place>>({})
  const close = useCallback(() => menu(undefined), [])
  const showLog = () => show('操作日志')
  /** The settings section asked for from the page; an ordinary opening of the dialog has none. */
  const [settingsStart, setSettingsStart] = useState<'ai'>()
  useEffect(() => {
    if (!modal) setSettingsStart(undefined)
  }, [modal])
  const setUpAi = () => {
    setSettingsStart('ai')
    show('设置')
  }
  const { notices, notify, dismiss } = useNotices()
  const { ask, answerAsk } = useAsk()
  const sessions = useRepoSessions({ notify, showLog })
  const { state, id, prefs, status, busy, sums, work, fetched, error, fail, problem, managing, running, loading, scanned, setScanned, refresh, manage, manageLock } =
    sessions
  const { view, comparing, historyScope, historyReveal } = places[id] ?? start
  const go = (next: Partial<Place>) => setPlaces((all) => ({ ...all, [id]: { ...(all[id] ?? start), ...next } }))
  const setHistoryScope = (names?: string[]) => go({ historyScope: names })
  const tabs = useMemo(() => state?.tabs.flatMap((tab) => state.repos.find((r) => r.id === tab) ?? []) ?? [], [state?.tabs, state?.repos])
  /** The repositories opened last, the one on screen first. */
  const recent = useRef<string[]>([])
  if (id && recent.current[0] !== id) recent.current = [id, ...recent.current.filter((r) => r !== id)].filter((r, i) => i < KEPT || hasUnsaved(r))
  const tasks = useTasks()
  const { working, active } = useWorking(sessions, tasks)
  const tagRemotes = useTagRemotes(id, status)
  /** The window's language choice, and the translator for attributes and plain strings made in this component. */
  const { primaryLang, secondaryLang } = prefs ?? defaultLangPrefs
  const lang = useMemo<LangPrefs>(() => ({ primaryLang, secondaryLang }), [primaryLang, secondaryLang])
  const t = useCallback((template: string, vars?: Vars) => tx(template, lang, vars), [lang])
  // Set while rendering, so the dates drawn in this pass already follow a language change.
  setDateLocale(lang.primaryLang)
  const git = useGitWrite(sessions, { notify, showLog, t })
  const { write } = git
  const { merging, setMerging, mergeConfirmed, mergeSkip, mergeCancel } = useMergeRun({ id, current: sessions.current, write, notify })
  const { results, runBatch } = useBatch(git, { notify, showOverview: () => setOverview(true) })
  const { save, saveState, switchTheme, switchAccent } = usePrefs(sessions)
  const pullHint = pullHints[prefs?.pullMode ?? 'ff']
  /**
   * Opens the branch comparison in place of the workspace. Each head is compared with the base,
   * which defaults to the current branch; with no heads, the upstream (or another local branch) is the head.
   */
  function compare(heads?: string[], base?: string) {
    if (!status) return
    const current = status.detached || !status.branch ? 'HEAD' : status.branch
    const other =
      status.upstream || status.branches.find((b) => !b.remote && b.name !== status.branch)?.name || current
    setOverview(false)
    go({ comparing: { base: base ?? current, heads: heads?.length ? heads : [other] } })
  }
  async function openRepo(rid: string) {
    flyTo(rid, '.overview')
    // The overview closes onto the repository asked for, not onto the one open before it.
    if (rid !== id) await manage({ op: 'visit', id: rid })
    setOverview(false)
  }
  useEffect(() => hastenAmbient(), [])
  /** With no repository open but some on the list, the overview is the home page; the welcome page is for an empty list. */
  const home = !!state?.version && !id && state.repos.length > 0
  const listing = !!state && (overview || home)
  /** At home the overview is not something to switch on or off. */
  const toggleOverview = () => !home && setOverview((o) => !o)
  /** A page about no one repository (the list of them, or the welcome page) has the window: sidebar and toolbar fold. */
  const bare = !!state && (listing || !id)
  // The overview reads every repository when it opens, then again each minute while the window has focus.
  const reloadAll = sums.reload
  useEffect(() => {
    if (!listing || !state?.version) return
    void reloadAll()
    const timer = setInterval(() => {
      if (document.hasFocus()) void reloadAll()
    }, 60000)
    return () => clearInterval(timer)
  }, [listing, state?.version, state?.repos.length, reloadAll])
  const copy = (text: string) => copyText(text, notify)
  function doRefresh() {
    fail('')
    if (id && state?.version) void refresh()
    else void manage({ op: 'load' })
  }
  /** Adds a repository; one that comes up on screen takes the place of the list it was asked for from. */
  async function addRepo(action: Parameters<typeof manage>[0]) {
    const next = await manage(action)
    if (next && next.active !== id) setOverview(false)
  }
  /** The ways to add a repository; `short` is for where they are buttons side by side. */
  const addActions: (SwitcherAction & { short: string })[] = [
    { label: '打开已有仓库…', short: '打开仓库', icon: IconFolderOpen, keys: keyLabel('open'), run: () => addRepo({ op: 'add' }) },
    { label: '初始化新仓库…', short: '初始化仓库', icon: IconFolderPlus, run: () => addRepo({ op: 'init' }) },
    {
      label: '克隆远程仓库…',
      short: '克隆仓库',
      icon: IconFetch,
      run: () =>
        prompt({
          title: '克隆仓库',
          vars: { hint: urlHint },
          fields: [{ label: '远程地址', hint: '{hint} 下一步选择空目录。' }],
          confirm: '选择目录',
          submit: ([url]) => addRepo({ op: 'clone', url }),
        }),
    },
  ]
  const add: PlainOption[] = addActions.map((a): PlainOption => [a.label, a.run])
  const width = prefs?.left ?? 240
  const ready = !!status && !busy
  const localNames = status?.branches.filter((b) => !b.remote).map((b) => b.name) ?? []
  function switchView(next: View) {
    setOverview(false)
    go({ view: next, comparing: undefined, historyScope: undefined, historyReveal: undefined })
    if (prefs?.middle === 0) save({ middle: 360 })
  }
  /** Opens the history with this commit selected (a tag's commit, say). Saved filters may hide its row; the detail still shows. */
  function revealCommit(hash: string) {
    switchView('history')
    go({ historyReveal: { hash } })
  }
  /** Opens the history with its commits limited to these branches. */
  function openHistory(names: string[]) {
    switchView('history')
    setHistoryScope(names)
  }
  /** The palette has no place to show what a check found, so it says so itself. */
  async function checkTags() {
    const answers = await tagRemotes.check()
    if (!answers || !status) return
    const lacking = unpushedTags(status, answers)
    if (!lacking) notify({ message: '没有远程回答，检查失败', tone: 'error' })
    else if (!lacking.size) notify({ message: '每个标签远程都有' })
    else notify({ message: '{count} 个标签有的远程还没有：{names}', vars: { count: lacking.size, names: [...lacking].slice(0, 5).join('、') + (lacking.size > 5 ? '…' : '') } })
  }
  /** Asked for outside the page: in the tray, on a notification, or with a key the page never gets. */
  const outside = {
    reload: () => void manage({ op: 'load' }),
    refresh: doRefresh,
    show: () => setOverview(false),
    settings: () => show('设置'),
    log: showLog,
    // Read first: only the tabs keep their summaries up to date.
    fetchAll: () => void sums.reload().then((fresh) => runBatch('fetch', planBatch('fetch', state?.repos ?? [], fresh, state?.missing, running))),
  }
  const fromOutside = useRef(outside)
  fromOutside.current = outside
  useEffect(() => api.onShortcut((name) => fromOutside.current[name]()), [])
  // The taskbar overlay dot says there is something to commit or push.
  const pendingWork = status ? status.changes.length + status.ahead : 0
  useEffect(() => {
    void api.setBadge(pendingWork).catch(() => {})
  }, [pendingWork])
  const marks: Record<string, TabMark> = Object.fromEntries(
    tabs.map((r) => [r.id, { ...work[r.id], busy: active[r.id], missing: state?.missing.includes(r.id) }]),
  )
  /** Tabs closed in this session, the last one first, with the place they had. */
  const closed = useRef<{ id: string; at: number }[]>([])
  const visit = (rid: string) => {
    setOverview(false)
    if (rid !== (sessions.heading.current || id)) void manage({ op: 'visit', id: rid })
  }
  const closeTab = (rid: string) => closeTabs([rid])
  /** Closes tabs. Those with unsaved work are asked about together, before any is closed. */
  function closeTabs(rids: string[], sure = false) {
    const going = tabs.flatMap((r, at) => (rids.includes(r.id) ? [{ id: r.id, name: r.name, at }] : []))
    const unsaved = sure ? [] : going.filter((r) => hasUnsaved(r.id))
    if (unsaved.length)
      return prompt({
        ...(going.length === 1
          ? {
              title: '关闭标签 {name}？',
              vars: { name: going[0]!.name },
              hint: '里面有一个还没执行的变基计划，关闭标签后会丢失。提交草稿会保留。',
            }
          : {
              title: '关闭 {count} 个标签？',
              vars: { count: going.length, names: unsaved.map((r) => r.name).join('、') },
              hint: '{names} 里有还没执行的变基计划，关闭标签后会丢失。提交草稿会保留。',
            }),
        fields: [],
        confirm: '关闭标签',
        danger: true,
        submit: () => closeTabs(rids, true),
      })
    for (const { id: rid, at } of going) {
      closed.current = [{ id: rid, at }, ...closed.current.filter((c) => c.id !== rid)]
      void manage({ op: 'closeTab', id: rid })
    }
  }
  async function reopenTab() {
    const last = closed.current.find((c) => state?.repos.some((r) => r.id === c.id) && !state.tabs.includes(c.id))
    if (!last) return
    closed.current = closed.current.filter((c) => c !== last)
    setOverview(false)
    if (await manage({ op: 'visit', id: last.id })) void manage({ op: 'moveTab', id: last.id, to: last.at })
  }
  const stepTab = (by: number) => {
    // Counted from where the last press was going, so pressing quickly skips nothing.
    const from = sessions.heading.current || id
    const at = tabs.findIndex((r) => r.id === from)
    if (tabs.length > 1) visit(tabs[(at + by + tabs.length) % tabs.length]!.id)
  }
  function tabMenu(e: MouseEvent, r: Repo) {
    const at = tabs.indexOf(r)
    const others = tabs.filter((o) => o !== r)
    const items = grouped(
      [
        ['关闭标签', () => closeTab(r.id)],
        ...(others.length ? ([['关闭其他标签', () => closeTabs(others.map((o) => o.id))]] as Option[]) : []),
      ],
      [
        ...(at > 0 ? ([['向左移动', () => manage({ op: 'moveTab', id: r.id, to: at - 1 })]] as Option[]) : []),
        ...(at < tabs.length - 1 ? ([['向右移动', () => manage({ op: 'moveTab', id: r.id, to: at + 1 })]] as Option[]) : []),
      ],
      [
        ['在资源管理器中显示', () => manage({ op: 'open', id: r.id })],
        ['在终端中打开', () => manage({ op: 'openTerminal', id: r.id })],
        ['复制路径', () => copy(r.path)],
      ],
    )
    menu(menuAt(e, items))
  }
  const autoRemote = status?.upstream?.split('/')[0] || status?.remotes[0]?.name
  useAutoFetch(sessions, { write, runBatch, autoRemote })
  useDrop(manage)
  useZoom(prefs, save, notify)
  useShortcuts({
    refresh: doRefresh,
    changes: () => status && switchView('changes'),
    history: () => status && switchView('history'),
    insights: () => status && switchView('insights'),
    stageAll: () => {
      if (!ready) return
      // The workspace owns its filter. A search with no matches must never fall back to staging everything.
      if (open === 'workspace:' + id && view === 'changes') {
        dispatchEvent(new CustomEvent('nova:stage-all', { detail: id }))
        return
      }
      const files = status.changes.filter((c) => !c.conflict && c.y !== '.').map((c) => c.path)
      if (files.length && files.length <= 5000) void write({ op: 'stage', files })
    },
    stash: () => {
      if (ready && status.changes.length) stashPrompt(prompt, write, true)
    },
    newBranch: () => ready && branchPrompt(prompt, write, localNames),
    sidebar: () => !bare && save({ left: width ? 0 : 240 }),
    nextTab: () => stepTab(1),
    prevTab: () => stepTab(-1),
    closeTab: () => id && closeTab(id),
    reopenTab: () => void reopenTab(),
    open: () => !busy && state?.version && addRepo({ op: 'add' }),
    overview: () => state?.version && toggleOverview(),
    palette: () => setPalette(true),
    settings: () => show('设置'),
    help: () => show('快捷键'),
    nextFile: () => nav('file', 1),
    prevFile: () => nav('file', -1),
    nextHunk: () => nav('hunk', 1),
    prevHunk: () => nav('hunk', -1),
  })
  /** Secondary actions of one repository: the menu of its row in the switcher and in the list of repositories. */
  function repoMenu(r: Repo, open: (id: string) => unknown) {
    return grouped(
      r.id === id ? [] : [['切换到此仓库', () => open(r.id)]],
      [
        ['在资源管理器中显示', () => manage({ op: 'open', id: r.id })],
        ['在外部编辑器中打开', () => manage({ op: 'openEditor', id: r.id })],
        ['在终端中打开', () => manage({ op: 'openTerminal', id: r.id })],
        ['复制路径', () => copy(r.path)],
      ],
      [
        [r.star ? '取消收藏' : '收藏', () => manage({ op: 'star', id: r.id })],
        ['设置分组…', () => groupPrompt(prompt, manage, [r], state?.repos ?? [])],
        ['重新定位…', () => manage({ op: 'locate', id: r.id })],
      ],
      [['从列表移除（不删除文件）', () => manage({ op: 'forget', id: r.id }), 'danger']],
    )
  }
  /** The branches worked on last, to switch to; the rest are one search away in the palette. */
  function branchMenu(s: Status): Options {
    const others = s.branches
      .filter((b) => !b.remote && (s.detached || b.name !== s.branch) && !s.worktrees.some((w) => !w.current && w.branch === b.name))
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    return grouped(
      others.slice(0, 12).map((b): Option => [b.name, () => ready && switchBranch(prompt, write, s, b.name), undefined, { icon: IconBranch }]),
      [
        ['新建分支…', () => ready && branchPrompt(prompt, write, localNames), undefined, { icon: IconBranchPlus }],
        ...(others.length > 12 ? ([['查找其他分支…', () => setPalette(true), undefined, { icon: IconSearch }]] as Option[]) : []),
      ],
    )
  }
  function toggleSwitcher(e: React.MouseEvent<HTMLElement>) {
    if (switcher) return openSwitcher(undefined)
    menu(undefined)
    openSwitcher({ control: e.currentTarget })
  }
  const uiNow = useRef({ id, save, copy, manage })
  uiNow.current = { id, save, copy, manage }
  // Only new when a preference changes: views kept out of sight draw again with it.
  const ui = useMemo(
    () => ({
      prefs: prefs!,
      save: (next: Partial<Prefs>) => uiNow.current.save(next),
      copy: (text: string) => uiNow.current.copy(text),
      reveal: (path: string) => void uiNow.current.manage({ op: 'revealFile', id: uiNow.current.id, path }),
      edit: (path: string) => void uiNow.current.manage({ op: 'openEditor', id: uiNow.current.id, path }),
    }),
    [prefs],
  )
  /** What fills the window beside the sidebar. */
  const open = listing ? 'overview' : comparing && status ? 'compare:' + id : status && prefs ? 'workspace:' + id : 'welcome'
  return (
    <LangProvider value={lang}>
      <Ui.Provider value={ui}>
        <Scene light={!!prefs?.edgeLight}>
        <TitleBar
          {...{ tabs, marks, toggleSwitcher, toggleOverview, bare, show, menu }}
          overview={listing}
          openPalette={() => setPalette(true)}
          active={id}
          select={visit}
          close={closeTab}
          move={(tab, to) => void manage({ op: 'moveTab', id: tab, to })}
          context={tabMenu}
          all={(e) => menu(menuFrom(e, tabs.map((tab): Option => [tab.name, () => visit(tab.id)]), t('全部标签')))}
          loaded={!!state?.version}
          sidebar={width > 0}
          toggleSidebar={() => save({ left: width ? 0 : 240 })}
          switching={!!switcher}
          onError={fail}
        />
        <Toolbar
          {...{ id, status, busy, working, prefs, save, branchMenu, pullHint, write, prompt, menu, show }}
          progressKey={managing ? '' : id}
          view={open.startsWith('workspace') ? view : undefined}
          setView={switchView}
          openPalette={() => setPalette(true)}
          refresh={doRefresh}
          bare={bare}
        />
        <ErrorBar sessions={sessions} show={show} />
        <div className="desk">
          {state && (
            <SidePane saved={bare ? 0 : width} save={save}>
              <Sidebar
                state={state}
                status={status}
                manage={manage}
                write={write}
                popup={menu}
                prompt={prompt}
                add={add}
                copy={copy}
                compare={compare}
                openHistory={openHistory}
                revealCommit={revealCommit}
                tagRemotes={tagRemotes}
                merge={(branches) =>
                  setMerging({ id, into: status?.branch ?? '', branches, done: 0, total: branches.length })
                }
                notify={notify}
                commitDrop={sidebarDropProps}
                stashView={(stash, close) =>
                  status && (
                    <StashView
                      id={state.active}
                      status={status}
                      stash={stash}
                      write={write}
                      prompt={prompt}
                      close={close}
                    />
                  )
                }
              />
            </SidePane>
          )}
          <Stage
            show={open}
            // Tabs lie side by side in their order; the overview and a comparison are reached from the bars above.
            side={(from, to) => {
              if (to === 'overview' || to.startsWith('compare:')) return [0, -1]
              const [a, b] = [from, to].map((name) => tabs.findIndex((r) => name === 'workspace:' + r.id))
              return a! >= 0 && b! >= 0 ? [b! > a! ? 1 : -1, 0] : [0, 1]
            }}
            layers={[
              {
                name: 'overview',
                render: () => state && (
                  <Overview
                    state={state}
                    current={id}
                    summaries={sums.summaries}
                    errors={sums.errors}
                    loading={sums.loading}
                    reload={() => void sums.reload()}
                    results={results}
                    running={running}
                    active={active}
                    runBatch={(op, steps) => void runBatch(op, steps)}
                    onError={(message) => notify({ message, tone: 'error' })}
                    cancel={(ids) => ids.forEach((rid) => api.cancel(rid).catch(problem))}
                    manage={(a) => void manage(a)}
                    prompt={prompt}
                    open={openRepo}
                    add={addActions}
                    menu={(e, items) => menu(menuFrom(e, items, t('添加仓库')))}
                    more={(e, r) => menu(menuFrom(e, repoMenu(r, openRepo), r.name))}
                    close={home ? undefined : () => setOverview(false)}
                  />
                ),
              },
              {
                name: 'compare:' + id,
                render: () => status && comparing && (
                  <Compare
                    id={id}
                    status={status}
                    base={comparing.base}
                    heads={comparing.heads}
                    pick={(base, heads) => go({ comparing: { base, heads } })}
                    close={() => go({ comparing: undefined })}
                    menu={(e, actions) => menu(menuAt(e, actions))}
                  />
                ),
              },
              // One page per repository: the one on screen is drawn, the others wait as they were left.
              ...recent.current.filter((rid) => rid === id || state?.tabs.includes(rid)).map((rid) => ({
                name: 'workspace:' + rid,
                keep: true,
                render: () => status && prefs && (
                  <Workspace
                    commitLint={!!prefs?.commitLint}
                    setUpAi={setUpAi}
                    id={id}
                    status={status}
                    busy={!!busy}
                    write={write}
                    manage={manage}
                    middle={prefs.middle}
                    resize={(middle) => save({ middle: Math.round(middle) })}
                    view={view}
                    setView={switchView}
                    historyScope={historyScope}
                    setHistoryScope={setHistoryScope}
                    historyReveal={historyReveal}
                    tagRemotes={tagRemotes}
                    prompt={prompt}
                    notify={notify}
                    problem={problem}
                  />
                ),
              })),
              {
                name: 'welcome',
                render: () => (
                  <Welcome
                    state={state}
                    failed={!!id && !!error}
                    startFailed={!state && sessions.startFailed}
                    loading={!state || ((loading || !!working) && !!id)}
                    busy={!!busy}
                    add={add}
                    manage={manage}
                    settings={() => show('设置')}
                    shortcuts={() => show('快捷键')}
                  />
                ),
              },
            ]}
          />
        </div>
        <StatusBar
          {...{ status, id, loading, error }}
          busy={working}
          fetched={fetched}
          cancel={() => api.cancel(manageLock.current === 'clone' ? '' : id).catch(problem)}
          openLogs={() => show('操作日志')}
          progressKey={managing ? '' : id}
          tasks={<TaskCenter tasks={tasks} repos={state?.repos ?? []} current={id} onError={fail} />}
        />
        </Scene>
        <TooltipHost />
        {switcher && state && (
          <RepoSwitcher
            anchor={switcher}
            repos={byRecent(state.repos)}
            missing={state.missing}
            current={{ id, status }}
            actions={addActions}
            load={(rid) => api.run(rid, { op: 'summary' })}
            close={() => openSwitcher(undefined)}
            onSwitch={(r) => {
              flyTo(r.id, '.sw-list')
              visit(r.id)
            }}
            onStar={(r) => manage({ op: 'star', id: r.id })}
            onLocate={(r) => manage({ op: 'locate', id: r.id })}
            onForget={(r) => manage({ op: 'forget', id: r.id })}
            onMore={(r, at) => {
              openSwitcher(undefined)
              const items = repoMenu(r, (rid) => manage({ op: 'visit', id: rid }))
              // Grown out of its button, which is read now: the switcher is gone once the menu is drawn.
              menu(at instanceof Element ? menuOn(at, items, r.name) : { ...at, items })
            }}
          />
        )}
        {scanned && (
          <ScanDialog
            scan={scanned}
            groups={state?.repos ?? []}
            close={() => setScanned(undefined)}
            add={(paths, group) => {
              setScanned(undefined)
              void manage({ op: 'addMany', paths, group })
            }}
          />
        )}
        {popup && <Menu popup={popup} close={close} />}
        {form && <Prompt form={form} close={() => prompt(undefined)} />}
        {merging?.id === id && status && (
          <MergePicker
            key={`${merging.done}:${merging.branches[0]}`}
            id={id}
            status={status}
            branch={merging.branches[0]}
            // Merged and skipped branches both count as passed, so the position follows the queue, not `done`.
            position={merging.total > 1 ? { index: merging.total - merging.branches.length + 1, total: merging.total } : undefined}
            submit={mergeConfirmed}
            skip={merging.branches.length > 1 ? mergeSkip : undefined}
            close={mergeCancel}
          />
        )}
        {ask && <Ask key={ask.id} ask={ask} answer={(ok, more) => answerAsk(ask.id, ok, more)} />}
        <Toasts items={notices} close={dismiss} />
        {palette && (
          <Palette
            commands={paletteCommands({
              ...{ state, id, status, view, localNames, autoRemote, pullHint, tagRemotes, manage, write, prompt, notify, show },
              ...{ doRefresh, compare, switchView, revealCommit, checkTags },
              showOverview: () => setOverview(true),
            })}
            close={() => setPalette(false)}
          />
        )}
        {modal && (
          <Dialog title={modal} close={() => show('')} backdropClose={modal === '设置'}>
            {modal === '操作日志' ? (
              <LogPanel copy={copy} />
            ) : modal === '快捷键' ? (
              <ShortcutList
                replay={() => {
                  writeStored('onboarding', true)
                  // On the page before the event is sent: a view out of sight does not listen.
                  flushSync(() => {
                    show('')
                    if (status) switchView('changes')
                  })
                  if (!status) notify({ message: '打开仓库后可在工作区查看新手引导' })
                  dispatchEvent(new Event('nova:onboarding'))
                }}
              />
            ) : (
              prefs &&
              state && (
                <Settings {...{ state, prefs, error, saveState, save, switchTheme, switchAccent, manage }} start={settingsStart} />
              )
            )}
          </Dialog>
        )}
      </Ui.Provider>
    </LangProvider>
  )
}
