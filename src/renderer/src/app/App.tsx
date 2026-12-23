import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { CloudDownload, FolderOpen, FolderPlus } from 'lucide-react'
import { type LangPrefs, tx, type Vars } from '@shared/i18n'
import type { Prefs, Repo, Status } from '@shared/ipc'
import { byRecent } from '@shared/repos'
import { setDateLocale } from '@/lib/format'
import { LangProvider } from '@/lib/i18n'
import { writeStored } from '@/lib/persist'
import { keyLabel, useShortcuts } from '@/lib/shortcuts'
import { Stage } from '@/motion/Stage'
import { Dialog, type Form, Prompt } from '@/ui/Dialog'
import { grouped, Menu, menuAt, type Option, type Options, type PlainOption, type Popup } from '@/ui/Menu'
import { Toasts } from '@/ui/Toast'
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
import { Ask } from './Ask'
import { api } from './bridge'
import { LogPanel, ProgressLine, ShortcutList, StatusBar } from './Chrome'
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
import { useZoom } from './hooks/useZoom'
import { paletteCommands } from './paletteCommands'
import { SidePane } from './SidePane'
import { TitleBar } from './TitleBar'
import { Workspace } from './Workspace'

/** Asks the open diff or file list to move; see WorkspaceDiff and History. */
const nav = (kind: 'file' | 'hunk', step: number) =>
  dispatchEvent(new CustomEvent('nova:nav', { detail: { kind, step } }))

/** Puts the window together: what is open, and which parts of the app show it. */
export function App() {
  const [popup, menu] = useState<Popup>(),
    [form, prompt] = useState<Form>(),
    [modal, show] = useState(''),
    [palette, setPalette] = useState(false),
    [view, setView] = useState<View>('changes'),
    [switcher, openSwitcher] = useState<SwitcherAnchor>(),
    [overview, setOverview] = useState(false),
    [comparing, setComparing] = useState<{ id: string; base: string; heads: string[] }>(),
    /** Branches the history is limited to, when it was opened from a multi-selection. */
    [historyScope, setHistoryScope] = useState<string[]>(),
    /** A commit the history should select once it opens; a new object each time, so asking again works. */
    [historyReveal, setHistoryReveal] = useState<{ id: string; hash: string }>()
  const close = useCallback(() => menu(undefined), [])
  const showLog = () => show('操作日志')
  const { notices, notify, dismiss } = useNotices()
  const { ask, answerAsk } = useAsk()
  const sessions = useRepoSessions({ notify, showLog })
  const { state, active, id, prefs, status, busy, sums, fetched, error, fail, problem, managing, running, loading, scanned, setScanned, refresh, manage, manageLock } =
    sessions
  const tasks = useTasks()
  const tagRemotes = useTagRemotes(id, status)
  /** The window's language choice, and the translator for attributes and plain strings made in this component. */
  const lang = useMemo<LangPrefs>(
    () => ({ primaryLang: prefs?.primaryLang ?? 'zh', secondaryLang: prefs?.secondaryLang ?? 'en' }),
    [prefs?.primaryLang, prefs?.secondaryLang],
  )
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
    setComparing({ id, base: base ?? current, heads: heads?.length ? heads : [other] })
  }
  async function openRepo(rid: string) {
    // The overview closes onto the repository asked for, not onto the one open before it.
    if (rid !== id) await manage({ op: 'visit', id: rid })
    setOverview(false)
  }
  // The overview reads every repository when it opens, then again each minute while the window has focus.
  const reloadAll = sums.reload
  useEffect(() => {
    if (!overview || !state?.version) return
    void reloadAll()
    const timer = setInterval(() => {
      if (document.hasFocus()) void reloadAll()
    }, 60000)
    return () => clearInterval(timer)
  }, [overview, state?.version, state?.repos.length, reloadAll])
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      notify({ message: '已复制到剪贴板' })
    } catch (e) {
      notify({ message: '复制失败 {error}', vars: { error: String(e) }, tone: 'error' })
    }
  }
  function doRefresh() {
    fail('')
    if (id && state?.version) void refresh()
    else void manage({ op: 'load' })
  }
  const addActions: SwitcherAction[] = [
    { label: '打开已有仓库…', icon: FolderOpen, keys: keyLabel('open'), run: () => manage({ op: 'add' }) },
    { label: '初始化新仓库…', icon: FolderPlus, run: () => manage({ op: 'init' }) },
    {
      label: '克隆远程仓库…',
      icon: CloudDownload,
      run: () =>
        prompt({
          title: '克隆仓库',
          vars: { hint: urlHint },
          fields: [{ label: '远程地址', hint: '{hint} 下一步选择空目录。' }],
          confirm: '选择目录',
          submit: ([url]) => manage({ op: 'clone', url }),
        }),
    },
  ]
  const add: PlainOption[] = addActions.map((a): PlainOption => [a.label, a.run])
  const width = prefs?.left ?? 240
  const ready = !!status && !busy
  const localNames = status?.branches.filter((b) => !b.remote).map((b) => b.name) ?? []
  function switchView(next: View) {
    setView(next)
    setComparing(undefined)
    setHistoryScope(undefined)
    setHistoryReveal(undefined)
    if (prefs?.middle === 0) save({ middle: 360 })
  }
  /** Opens the history with this commit selected (a tag's commit, say). Saved filters may hide its row; the detail still shows. */
  function revealCommit(hash: string) {
    switchView('history')
    setHistoryReveal({ id, hash })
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
  const refreshKey = useRef(doRefresh)
  refreshKey.current = doRefresh
  useEffect(
    () =>
      api.onShortcut((name) => {
        if (name === 'reload') void manage({ op: 'load' })
        else refreshKey.current()
      }),
    [],
  )
  // The taskbar overlay dot says there is something to commit or push.
  const pendingWork = status ? status.changes.length + status.ahead : 0
  useEffect(() => {
    void api.setBadge(pendingWork).catch(() => {})
  }, [pendingWork])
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
      const files = status?.changes.filter((c) => !c.conflict && c.y !== '.').map((c) => c.path) ?? []
      if (ready && files.length && files.length <= 5000) void write({ op: 'stage', files })
    },
    stash: () => {
      if (ready && status.changes.length) stashPrompt(prompt, write, true)
    },
    newBranch: () => ready && branchPrompt(prompt, write, localNames),
    sidebar: () => save({ left: width ? 0 : 240 }),
    open: () => !busy && state?.version && manage({ op: 'add' }),
    overview: () => state?.version && setOverview((o) => !o),
    palette: () => setPalette(true),
    settings: () => show('设置'),
    help: () => show('快捷键'),
    nextFile: () => nav('file', 1),
    prevFile: () => nav('file', -1),
    nextHunk: () => nav('hunk', 1),
    prevHunk: () => nav('hunk', -1),
  })
  /** Secondary actions of one repository, shown as a menu where the switcher was. */
  function repoActions(r: Repo, x: number, y: number) {
    const items = grouped(
      r.id === id ? [] : [['切换到此仓库', () => manage({ op: 'visit', id: r.id })]],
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
    openSwitcher(undefined)
    menu({ x, y, items })
  }
  /** The branches worked on last, to switch to; the rest are one search away in the palette. */
  function branchMenu(s: Status): Options {
    const others = s.branches
      .filter((b) => !b.remote && (s.detached || b.name !== s.branch) && !s.worktrees.some((w) => !w.current && w.branch === b.name))
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    return grouped(
      others.slice(0, 12).map((b): Option => [b.name, () => ready && switchBranch(prompt, write, s, b.name)]),
      [
        ['新建分支…', () => ready && branchPrompt(prompt, write, localNames)],
        ...(others.length > 12 ? ([['查找其他分支…', () => setPalette(true)]] as Option[]) : []),
      ],
    )
  }
  function toggleSwitcher(e: React.MouseEvent<HTMLElement>) {
    if (switcher) return openSwitcher(undefined)
    menu(undefined)
    const r = e.currentTarget.getBoundingClientRect()
    openSwitcher({ left: r.left, bottom: r.bottom, width: r.width })
  }
  const uiNow = useRef({ id, save, copy, manage })
  uiNow.current = { id, save, copy, manage }
  // Only new when a preference changes: views kept out of sight draw again with it.
  const ui = useMemo(
    () => ({
      prefs: prefs!,
      save: (next: Partial<Prefs>) => uiNow.current.save(next),
      copy: (text: string) => void uiNow.current.copy(text),
      reveal: (path: string) => void uiNow.current.manage({ op: 'revealFile', id: uiNow.current.id, path }),
      edit: (path: string) => void uiNow.current.manage({ op: 'openEditor', id: uiNow.current.id, path }),
    }),
    [prefs],
  )
  /** What fills the window beside the sidebar. */
  const open = overview && state ? 'overview' : comparing?.id === id && status ? 'compare' : status && prefs ? 'workspace' : 'welcome'
  return (
    <LangProvider value={lang}>
      <Ui.Provider value={ui}>
        <TitleBar
          {...{ id, active, status, busy, loading, overview, toggleSwitcher, add, branchMenu, pullHint, write, prompt, menu, show }}
          loaded={!!state?.version}
          sidebar={width > 0}
          toggleSidebar={() => save({ left: width ? 0 : 240 })}
          switching={!!switcher}
          toggleOverview={() => setOverview((o) => !o)}
          openPalette={() => setPalette(true)}
          refresh={doRefresh}
          onError={fail}
        />
        <ProgressLine busy={!!busy} id={managing ? '' : id} />
        <ErrorBar sessions={sessions} show={show} />
        <div className="desk">
          {state && (
            <SidePane saved={width} save={save}>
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
                    runBatch={(op, steps) => void runBatch(op, steps)}
                    onError={(message) => notify({ message, tone: 'error' })}
                    cancel={(ids) => ids.forEach((rid) => api.cancel(rid).catch(problem))}
                    manage={(a) => void manage(a)}
                    prompt={prompt}
                    open={openRepo}
                    close={() => setOverview(false)}
                  />
                ),
              },
              {
                name: 'compare',
                render: () => status && comparing && (
                  <Compare
                    id={id}
                    status={status}
                    base={comparing.base}
                    heads={comparing.heads}
                    pick={(base, heads) => setComparing({ id, base, heads })}
                    close={() => setComparing(undefined)}
                    menu={(e, actions) => menu(menuAt(e, actions))}
                  />
                ),
              },
              {
                name: 'workspace',
                keep: true,
                render: () => status && prefs && (
                  <Workspace
                    key={id}
                    commitLint={!!prefs?.commitLint}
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
                    historyReveal={historyReveal?.id === id ? historyReveal : undefined}
                    tagRemotes={tagRemotes}
                    prompt={prompt}
                    notify={notify}
                    problem={problem}
                  />
                ),
              },
              {
                name: 'welcome',
                render: () => (
                  <Welcome
                    state={state}
                    failed={!!id && !!error}
                    loading={!state || ((loading || !!busy) && !!id)}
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
          {...{ status, id, busy, loading, error }}
          fetched={fetched}
          openChanges={() => switchView('changes')}
          cancel={() => api.cancel(manageLock.current === 'clone' ? '' : id).catch(problem)}
          openLogs={() => show('操作日志')}
          progressKey={managing ? '' : id}
          tasks={<TaskCenter tasks={tasks} repos={state?.repos ?? []} current={id} onError={fail} />}
        />
        {switcher && state && (
          <RepoSwitcher
            anchor={switcher}
            repos={byRecent(state.repos)}
            missing={state.missing}
            current={{ id, status }}
            actions={addActions}
            load={(rid) => api.run(rid, { op: 'summary' })}
            close={() => openSwitcher(undefined)}
            onSwitch={(r) => manage({ op: 'visit', id: r.id })}
            onStar={(r) => manage({ op: 'star', id: r.id })}
            onLocate={(r) => manage({ op: 'locate', id: r.id })}
            onForget={(r) => manage({ op: 'forget', id: r.id })}
            onMore={repoActions}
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
        {ask && <Ask key={ask.id} ask={ask} answer={(ok) => answerAsk(ask.id, ok)} />}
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
              <LogPanel copy={(t) => void copy(t)} />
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
                <Settings {...{ state, prefs, error, saveState, save, switchTheme, switchAccent, manage }} />
              )
            )}
          </Dialog>
        )}
      </Ui.Provider>
    </LangProvider>
  )
}
