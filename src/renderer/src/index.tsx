import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { useState, useRef, useEffect, useCallback, useMemo, type CSSProperties } from 'react'
import {
  PanelLeft,
  GitBranch,
  ArrowDownToLine,
  ArrowUpFromLine,
  Archive,
  CloudDownload,
  RefreshCw,
  Settings as SettingsIcon,
  Plus,
  ChevronDown,
  AlertCircle,
  Keyboard,
  X,
  Globe,
  FolderOpen,
  FolderPlus,
  Search,
  LayoutGrid,
} from 'lucide-react'
import type { Action, AskRequest, Command, Prefs, Repo, ScanResult, State, Status } from '../../shared/ipc'
import { tx, type LangPrefs, type Vars } from '../../shared/i18n'
import {
  Menu,
  Ask,
  Dialog,
  Prompt,
  Toasts,
  Ui,
  menuAt,
  type Option,
  type Options,
  type PlainOption,
  grouped,
  type Form,
  type Notice,
  type Popup,
  type Toasted,
} from './components'
import { LangProvider, T } from './i18n'
import Sidebar, { branchPrompt, remotePrompt, switchBranch, urlHint } from './Sidebar'
import Workspace, { stashPrompt, type View } from './Workspace'
import { Logo, Welcome } from './Welcome'
import RepoSwitcher, { type SwitcherAction, type SwitcherAnchor } from './RepoSwitcher'
import { activeHistory } from './history/active'
import { contextCommands } from './history/contextCommands'
import { Palette, type Command as PaletteCommand } from './Palette'
import { Settings, type SaveState } from './Settings'
import { LogPanel, ProgressLine, SyncPercent, ShortcutList, StatusBar, WindowControls } from './Chrome'
import { keyLabel, useShortcuts } from './shortcuts'
import { addLog, clearProgress, errorText, reportProgress } from './session'
import { askRecovery } from './history/Recovery'
import { opName } from './ops'
import { setDateLocale } from './format'
import { unpushedTags, useTagRemotes } from './useTagRemotes'
import { TaskCenter, useTasks } from './TaskCenter'
import { byRecent } from '../../shared/repos'
import { planBatch, type BatchOp, type Step } from '../../shared/batch'
import { Overview, ScanDialog, groupPrompt, type BatchResult } from './Overview'
import { Compare } from './Compare'
import { MergePicker } from './MergePicker'
import { useSummaries } from './summaries'
import { ErrorBoundary } from './ErrorBoundary'
import { Stage } from './Stage'
import { HOLD_MS } from './held'
import { writeStored } from './persist'
import { isWindows11 } from './platform'
import { applyAccent } from './accent'
import './styles/tokens.css'
import './styles/i18n.css'
// Loaded last on purpose: its reduced-motion keyframes replace the same-named ones in the other sheets.
import './styles/motion.css'
/** Writes whose success notice offers to undo them from the operation log. */
const undoOffered = new Set(['rewrite', 'splitCommit', 'resetTo', 'cherryPick', 'revert', 'rebase', 'merge', 'checkout', 'undo'])
/** Writes that keep a copy of what they replace (see trash.ts); the notice afterwards offers it back. */
const restoreOffered = new Set(['discard', 'patch', 'resolveOurs', 'resolveTheirs', 'resolveText', 'abort', 'trashRestore'])
const api = window.nova
/** Asks the open diff or file list to move; see WorkspaceDiff and History. */
const nav = (kind: 'file' | 'hunk', step: number) =>
  dispatchEvent(new CustomEvent('nova:nav', { detail: { kind, step } }))
/** A run of merges into one branch. `branches[0]` is the one being chosen now; `done` went in before it. */
type MergeRun = { id: string; into: string; branches: string[]; done: number; total: number }
const none: never[] = []
/** How long opening another repository waits for its status, so that both change on screen in one step. */
const SWITCH_WAIT_MS = 400
/** The batch summary line: one template per combination, so every part translates as a whole. */
function batchText(auto: boolean, bad: number, skipped: number): string {
  const mode = auto ? '自动' : '批量'
  if (bad && skipped) return `${mode} {op}：成功 {ok} 个，失败 {bad} 个，跳过 {skipped} 个`
  if (bad) return `${mode} {op}：成功 {ok} 个，失败 {bad} 个`
  if (skipped) return `${mode} {op}：成功 {ok} 个，跳过 {skipped} 个`
  return `${mode} {op}：成功 {ok} 个`
}
/** The status of a repository as the window keeps it: the time of the last fetch beside it, not in it. */
async function readStatus(id: string, cached = false) {
  const { fetched, ...status } = await api.run(id, { op: 'status', ...(cached && { cached: true }) })
  return { id, status, fetched }
}
function App() {
  const [state, set] = useState<State>(),
    [snap, snapshot] = useState<{ id: string; status: Status; fetched?: number }>(),
    [error, fail] = useState(''),
    /** Label of the repository action (add, clone, switch…) in progress; these run one at a time. */
    [managing, setManaging] = useState(''),
    /** Label of the Git task running in each repository, by repository id. */
    [running, setRunning] = useState<Record<string, string>>({}),
    [loading, load] = useState(false)
  const [popup, menu] = useState<Popup>(),
    [form, prompt] = useState<Form>(),
    [modal, show] = useState(''),
    [palette, setPalette] = useState(false),
    [left, drag] = useState<number>(),
    [view, setView] = useState<View>('changes'),
    [notices, setNotices] = useState<Toasted[]>([]),
    [switcher, openSwitcher] = useState<SwitcherAnchor>(),
    [overview, setOverview] = useState(false),
    [comparing, setComparing] = useState<{ id: string; base: string; heads: string[] }>(),
    /** Merges into the current branch in the repository `id`, choosing commits, one branch after another. */
    [merging, setMerging] = useState<MergeRun>(),
    /** Branches the history is limited to, when it was opened from a multi-selection. */
    [historyScope, setHistoryScope] = useState<string[]>(),
    /** A commit the history should select once it opens; a new object each time, so asking again works. */
    [historyReveal, setHistoryReveal] = useState<{ id: string; hash: string }>(),
    /** Outcome of the last batch Fetch, Pull or Push in each repository. */
    [results, setResults] = useState<Record<string, BatchResult>>({}),
    [scanned, setScanned] = useState<ScanResult>()
  const close = useCallback(() => menu(undefined), [])
  const noticeKey = useRef(0)
  /** Shows a notice. A repeat of the same message replaces it; the newest three stay, so an Undo is not pushed out by a copy confirmation. */
  const notify = useCallback((n: Notice) => {
    setNotices((prev) => [
      ...prev.filter((p) => p.message !== n.message || JSON.stringify(p.vars) !== JSON.stringify(n.vars)),
      { ...n, key: ++noticeKey.current },
    ])
  }, [])
  const dismiss = useCallback((key: number) => setNotices((prev) => prev.filter((n) => n.key !== key)), [])
  /** The question from the main process on screen (confirmations before Git writes); the main process sends one at a time. */
  const [ask, setAsk] = useState<AskRequest | null>(null)
  useEffect(() => api.onAsk(setAsk), [])
  // While a question is on screen the page confirms it to the main process, at once and then every second.
  // A page that stops (hung) stops confirming; the main process then asks it in the system dialog, and the
  // reply says the question is no longer open, so the page drops it.
  const openId = ask?.id
  useEffect(() => {
    if (openId === undefined) return
    const beat = () =>
      api.replyAsk(openId).then(
        (open) => {
          if (!open) setAsk((prev) => (prev?.id === openId ? null : prev))
        },
        (err) => api.logError(String(err)),
      )
    void beat()
    const timer = setInterval(() => void beat(), 1000)
    return () => clearInterval(timer)
  }, [openId])
  const answerAsk = useCallback((id: number, ok: boolean) => {
    api.replyAsk(id, ok).catch((err) => api.logError(String(err)))
    // Only the question that was answered is dropped; a newer one that arrived meanwhile stays.
    setAsk((prev) => (prev?.id === id ? null : prev))
  }, [])
  const active = state?.repos.find((r) => r.id === state.active),
    id = active?.id ?? '',
    prefs = state?.prefs,
    status = snap?.id === id ? snap.status : undefined,
    busy = managing || running[id] || '',
    tasks = useTasks(),
    sums = useSummaries(state?.repos ?? none, state?.missing ?? none)
  const tagRemotes = useTagRemotes(id, status)
  /** The window's language choice, and the translator for attributes and plain strings made in this component. */
  const lang = useMemo<LangPrefs>(
    () => ({ primaryLang: prefs?.primaryLang ?? 'zh', secondaryLang: prefs?.secondaryLang ?? 'en' }),
    [prefs?.primaryLang, prefs?.secondaryLang],
  )
  const t = useCallback((template: string, vars?: Vars) => tx(template, lang, vars), [lang])
  // Set while rendering, so the dates drawn in this pass already follow a language change.
  setDateLocale(lang.primaryLang)
  // The merge picker belongs to the repository it was opened in; switching away closes it for good.
  useEffect(() => setMerging(undefined), [id])
  const sidebarDragOrigin = useRef(0)
  const serial = useRef(0),
    /** The repository action in progress (one at a time, app-wide). */
    manageLock = useRef(''),
    /** The Git command in progress per repository id; different repositories work side by side. */
    locks = useRef<Record<string, string>>({}),
    pending = useRef(false),
    current = useRef(id),
    repoList = useRef(state?.repos ?? [])
  current.current = id
  repoList.current = state?.repos ?? []
  const nameOf = (rid: string) => repoList.current.find((r) => r.id === rid)?.name ?? rid
  const log = addLog
  const problem = useCallback((e: unknown) => {
    const msg = errorText(e)
    fail(msg)
    addLog(msg, 'error')
  }, [])
  /** A status read slower than 1.5 s offers Git's speedups once per repository and session. */
  const offered = useRef(new Set<string>())
  const slowRef = useRef<(rid: string, ms: number, s: Status) => void>(() => {})
  /** The status read that opening a repository began; the first refresh of that repository takes it over. */
  const early = useRef<{ id: string; started: number; read: ReturnType<typeof readStatus> }>(undefined)
  /** Reads the status of a repository about to open; undefined when it fails or takes too long (refresh then deals with it). */
  const readAhead = async (rid: string) => {
    const read = readStatus(rid)
    early.current = { id: rid, started: performance.now(), read }
    const late = new Promise<undefined>((done) => setTimeout(done, SWITCH_WAIT_MS))
    return Promise.race([read, late]).catch(() => undefined)
  }
  const refresh = useCallback(
    async (force = true) => {
      // Taken even when this refresh does not run: once a command has ended, a status read before it is out of date.
      const begun = early.current?.id === id ? early.current : undefined
      if (begun) early.current = undefined
      if (!id || !state?.version || locks.current[id] || manageLock.current || (!force && pending.current)) return
      const token = ++serial.current
      pending.current = true
      if (force) load(true)
      try {
        const started = begun?.started ?? performance.now()
        // A forced read (opening, focus, F5) reads branches and tags again; the rest may use the cache.
        const { fetched, status: s } = await (begun?.read ?? readStatus(id, !force))
        slowRef.current(id, performance.now() - started, s)
        if (token === serial.current) {
          // An unchanged status keeps its identity, so history paging and open menus survive a re-read. The time of the
          // last fetch is kept beside it: a fetch that brings nothing must not make open diffs read again.
          snapshot((old) => {
            const same = old?.id === id && (old.status === s || JSON.stringify(old.status) === JSON.stringify(s))
            return same && old.fetched === fetched ? old : { id, status: same ? old.status : s, fetched }
          })
        }
      } catch (e) {
        if (token === serial.current) {
          snapshot(undefined)
          problem(e)
        }
      } finally {
        if (token === serial.current) {
          load(false)
          pending.current = false
        }
      }
    },
    [id, state?.version, problem],
  )
  useEffect(() => {
    void refresh()
    const focus = () => {
      if (!pending.current) void refresh(true)
    }
    window.addEventListener('focus', focus)
    // Changes on disk arrive through the file watcher; this slow poll is only a safety net.
    const timer = setInterval(() => {
      if (document.hasFocus()) void refresh(false)
    }, 30000)
    const off = api.onChanged((changed) => {
      if (changed === current.current) void refresh(false)
    })
    return () => {
      off()
      serial.current++
      pending.current = false
      load(false)
      clearInterval(timer)
      window.removeEventListener('focus', focus)
    }
  }, [refresh, active?.path])
  useEffect(
    () =>
      api.progress((key, line) => {
        // Lines from a repository in the background are logged under its name.
        reportProgress(line, key, key && key !== current.current ? nameOf(key) : '')
      }),
    [],
  )
  /** The repository asked for while another one was opening; it is opened next. */
  const visitNext = useRef<string>(undefined)
  async function manage(a: Action): Promise<State | undefined> {
    if (manageLock.current) {
      if (manageLock.current === 'visit' && a.op === 'visit') visitNext.current = a.id
      return
    }
    if ((a.op === 'forget' || a.op === 'locate') && locks.current[a.id]) {
      notify({
        message: '{repo} 正在{op}，请等它完成后再试',
        vars: { repo: nameOf(a.id), op: opName(locks.current[a.id]) },
      })
      return
    }
    const quiet =
      a.op === 'prefs' ||
      a.op === 'star' ||
      a.op === 'open' ||
      a.op === 'revealFile' ||
      a.op === 'openEditor' ||
      a.op === 'openTerminal' ||
      a.op === 'openLogs' ||
      a.op === 'group'
    let announce: ReturnType<typeof setTimeout> | undefined
    if (!quiet) {
      manageLock.current = a.op
      // Opening another repository is usually done before a busy state could be read, so that is only shown when it lasts.
      if (a.op === 'visit') announce = setTimeout(() => setManaging('处理中'), HOLD_MS)
      else setManaging(a.op === 'clone' ? '克隆中' : '处理中')
      clearProgress('')
      fail('')
    }
    try {
      // Which repository a visit opens is known beforehand, so its status is read meanwhile.
      const ahead = a.op === 'visit' && a.id !== current.current ? { id: a.id, status: readAhead(a.id) } : undefined
      const result = await api.manage(a)
      const { scan, added, ...next } = result
      // The open repository stays on screen until the status of the next one is there.
      const opens = !!stateRef.current && !!next.version && !!next.active && next.active !== current.current
      const first = opens ? await (ahead?.id === next.active ? ahead.status : readAhead(next.active)) : undefined
      set(next)
      if (first) snapshot(first)
      if (scan) setScanned(scan)
      if (added) {
        const bad = added.filter((x) => x.error)
        for (const x of bad) addLog('添加 {path} 失败\n{error}', 'error', { path: x.path, error: x.error ?? '' })
        notify({
          message: bad.length ? '已添加 {count} 个仓库，{bad} 个未添加' : '已添加 {count} 个仓库',
          vars: { count: added.length - bad.length, bad: bad.length },
          tone: bad.length ? 'error' : undefined,
          action: bad.length ? ['查看日志', () => show('操作日志')] : undefined,
        })
        void sums.reload()
      }
      if (!quiet && result.active === id && result.version === state?.version) {
        manageLock.current = ''
        void refresh()
      }
      return result
    } catch (e) {
      problem(e)
    } finally {
      clearTimeout(announce)
      if (!quiet) {
        manageLock.current = ''
        setManaging('')
        clearProgress('')
        const next = visitNext.current
        visitNext.current = undefined
        if (a.op === 'visit' && next && next !== a.id) void manage({ op: 'visit', id: next })
      }
    }
  }
  useEffect(() => {
    void manage({ op: 'load' })
  }, [])
  const [win11, setWin11] = useState(false)
  useEffect(() => {
    void isWindows11().then(setWin11)
  }, [])
  useEffect(() => {
    if (prefs) {
      const root = document.documentElement
      root.dataset.theme = prefs.theme
      root.dataset.accent = prefs.accent
      root.dataset.density = prefs.density
      root.lang = prefs.primaryLang === 'en' ? 'en' : 'zh-CN'
      // Mica is drawn by the window only on Windows 11, so the translucent surfaces follow that.
      root.dataset.mica = prefs.mica && win11 ? 'on' : 'off'
      root.style.fontSize = prefs.font + 'px'
      applyAccent(root, prefs.accent, prefs.accentColor)
    }
  }, [prefs, win11])
  /**
   * Runs a Git command in a repository (the open one unless `rid` says otherwise). Each repository
   * runs one command at a time; other repositories are not held up. A quiet run (batch operations)
   * reports failure only in its result and the log, since the overview shows it in the row.
   */
  async function exec(c: Command, rid: string, quiet = false): Promise<{ output?: string; error?: string }> {
    if (!rid || manageLock.current) return { error: '正在处理仓库列表，请稍后再试' }
    const repo = nameOf(rid),
      label = opName(c.op)
    if (locks.current[rid]) {
      const vars = { op: opName(locks.current[rid]) }
      if (!quiet) notify({ message: '{repo} 正在{op}，请等它完成后再试', vars: { repo, ...vars } })
      return { error: t('{repo} 正在{op}，请等它完成后再试', { repo, ...vars }) }
    }
    locks.current[rid] = c.op
    setRunning((r) => ({ ...r, [rid]: label }))
    if (rid === current.current) {
      serial.current++
      pending.current = false
      load(false)
      if (!quiet) fail('')
    }
    clearProgress(rid)
    log('{repo} · {label}', 'info', { repo, label })
    try {
      const result = await api.run(rid, c)
      const output = typeof result === 'string' ? result : ''
      log('{repo} · {label} 完成 {output}', 'info', { repo, label, output })
      return { output }
    } catch (e) {
      const error = errorText(e)
      if (quiet) addLog('{repo} · {label} 失败\n{error}', 'error', { repo, label, error })
      else if (rid === current.current) problem(e)
      else {
        // A repository in the background: a notice, not the banner that belongs to the open one.
        addLog('{repo} · {label} 失败\n{error}', 'error', { repo, label, error })
        notify({
          message: '{repo} · {label} 失败',
          vars: { repo, label },
          tone: 'error',
          action: ['查看日志', () => show('操作日志')],
        })
      }
      return { error }
    } finally {
      delete locks.current[rid]
      setRunning((r) => {
        const next = { ...r }
        delete next[rid]
        return next
      })
      clearProgress(rid)
      if (rid === current.current) void refresh(false)
      if (summaryIds.current.has(rid)) void sums.reload([rid])
    }
  }
  const pullHints = {
    ff: '快进拉取上游提交',
    merge: '拉取上游提交，分叉时合并',
    rebase: '拉取上游提交，分叉时变基',
  }
  const pullHint = pullHints[prefs?.pullMode ?? 'ff']
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  slowRef.current = (rid, ms, s) => {
    if (ms < 1500 || s.speedup.untrackedCache || offered.current.has(rid)) return
    offered.current.add(rid)
    const name = state?.repos.find((r) => r.id === rid)?.name ?? '这个仓库'
    notify({
      message: '读取 {name} 的状态用了 {seconds} 秒，开启 Git 加速后会快很多',
      vars: { name, seconds: (ms / 1000).toFixed(1) },
      action: ['开启加速', () => void write({ op: 'speedup', enable: true }, rid)],
    })
  }
  /** Applies the Fetch prune and Pull mode preferences to commands that leave them unset. */
  function withPrefs(c: Command): Command {
    if (c.op === 'fetch' && c.prune === undefined) return { ...c, prune: !!prefsRef.current?.prune }
    if (c.op === 'pull' && !c.mode) return { ...c, mode: prefsRef.current?.pullMode ?? 'ff' }
    return c
  }
  /** Runs a Git command; resolves to Git's output, or null when it failed or could not start. */
  async function write(c: Command, rid = id): Promise<string | null> {
    const started = Date.now()
    const r = await exec(withPrefs(c), rid)
    if (r.error === undefined && undoOffered.has(c.op)) void offerUndo(c.op, rid, started)
    if (r.error === undefined && restoreOffered.has(c.op) && !(c.op === 'patch' && c.mode !== 'discard')) void offerRestore(c.op, rid, started)
    return r.error === undefined ? (r.output ?? '') : null
  }
  /**
   * Says a recorded write is done, with a button that undoes exactly the log entry it made (after an undo, that is
   * the redo). A later write does not change what the button undoes; the main process refuses it once it no longer can.
   */
  async function offerUndo(op: Command['op'], rid: string, started: number) {
    const entry = await api.run(rid, { op: 'undoLog' }).then(
      (log) => log[0],
      () => undefined,
    )
    const label = { message: '{label} 完成', vars: { label: opName(op) } }
    // A write that moved nothing made no entry: the newest one is then an older operation's.
    if (!entry || entry.op !== op || entry.time < started) return notify(label)
    notify({ ...label, action: [op === 'undo' ? '重做' : '撤销', () => void undoEntry(rid, entry.id)] })
  }
  /** Says files were replaced, with a button that puts the copy made just before back. Silent when nothing was lost. */
  async function offerRestore(op: Command['op'], rid: string, started: number) {
    const entry = await api.run(rid, { op: 'trashLog' }).then(
      (list) => list[0],
      () => undefined,
    )
    if (!entry || ![op, op + 'Staged'].includes(entry.op) || entry.time < started) {
      if (op === 'trashRestore') notify({ message: '已恢复丢弃的更改' })
      return
    }
    notify({
      message: op === 'trashRestore' ? '已恢复；文件里更新的改动也留了副本' : '{label} 完成，原内容留有副本',
      vars: { label: opName(op) },
      action: ['恢复', () => void write({ op: 'trashRestore', id: entry.id }, rid)],
    })
  }
  /** Undoes one operation log entry of a repository (the main process confirms first and shows what moves). */
  async function undoEntry(rid: string, id: string) {
    try {
      const entry = (await api.run(rid, { op: 'undoLog' })).find((e) => e.id === id)
      if (!entry) return notify({ message: '这条操作记录已不存在，请刷新', tone: 'error' })
      if (!entry.undoable) return notify({ message: entry.reason ?? '这次操作已无法撤销', tone: 'error' })
      await write({ op: 'undo', id }, rid)
    } catch (e) {
      notify({ message: '读取操作记录失败 {error}', vars: { error: errorText(e) }, tone: 'error' })
    }
  }
  /** Ends a merge run. A single merge already reports its own failure; a batch says how far it got. */
  function endMerge(m: MergeRun, stop?: 'failed' | 'cancelled') {
    setMerging(undefined)
    if (m.total < 2) return
    if (stop === 'failed')
      notify({
        message: '已合并 {done} 个；{branch} 失败，未处理：{rest}',
        vars: { done: m.done, branch: m.branches[0]!, rest: m.branches.slice(1).join('、') || '无' },
        tone: 'error',
      })
    else if (stop === 'cancelled')
      notify({ message: '已合并 {done} 个；已取消其余 {count} 个', vars: { done: m.done, count: m.branches.length } })
    else notify({ message: '已合并 {done} 个分支到 {into}', vars: { done: m.done, into: m.into } })
  }
  /** Runs the merge the picker confirmed. A batch opens the next branch's picker once one goes in; a failure stops it. */
  async function mergeConfirmed(c: Command) {
    const m = merging
    if (!m) return
    setMerging(undefined)
    if ((await write(c, m.id)) === null) return endMerge(m, 'failed')
    const next = { ...m, branches: m.branches.slice(1), done: m.done + 1 }
    if (!next.branches.length) return endMerge({ ...m, done: m.done + 1 })
    if (current.current === m.id) return setMerging(next)
    // The user went to another repository while this merge ran: the rest is not started there, and the notice says so.
    notify({
      message: '已合并 {done} 个；已切换仓库，未处理：{rest}',
      vars: { done: next.done, rest: next.branches.join('、') },
    })
  }
  /** Moves past the branch whose picker is open, without merging it. */
  function mergeSkip() {
    if (merging) setMerging({ ...merging, branches: merging.branches.slice(1) })
  }
  function mergeCancel() {
    if (merging) endMerge(merging, 'cancelled')
  }
  /**
   * Runs a planned batch: every repository at once, with the main process keeping at most four
   * on the network. A failure stays in its row; the rest carry on.
   */
  async function runBatch(op: BatchOp, steps: Step[], auto = false) {
    const go = steps.filter((s) => s.command)
    setResults((prev) => {
      const next = { ...prev }
      for (const s of steps)
        if (s.command) next[s.repo.id] = { op, state: 'running' }
        else if (!auto) next[s.repo.id] = { op, state: 'skipped', message: s.skip }
      return next
    })
    if (!go.length) {
      if (!auto) notify({ message: '没有可以 {op} 的仓库', vars: { op: opName(op) } })
      return
    }
    const outcomes = await Promise.all(
      go.map(async (s) => {
        const c = s.command!
        // Batch Pull always stays fast-forward only; the Fetch prune preference still applies.
        const r = await exec(c.op === 'fetch' ? withPrefs(c) : c, s.repo.id, true)
        setResults((prev) => ({
          ...prev,
          [s.repo.id]: r.error === undefined ? { op, state: 'ok' } : { op, state: 'failed', message: r.error },
        }))
        return r.error === undefined
      }),
    )
    const bad = outcomes.filter((ok) => !ok).length
    const skipped = steps.length - go.length
    if (!auto || bad)
      notify({
        message: batchText(auto, bad, skipped && !auto ? skipped : 0),
        vars: { op: opName(op), ok: go.length - bad, bad, skipped },
        tone: bad ? 'error' : undefined,
        action: bad ? ['查看总览', () => setOverview(true)] : undefined,
      })
  }
  const summaryIds = useRef(new Set<string>())
  summaryIds.current = new Set(Object.keys(sums.summaries))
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
  // Preference changes show at once and are written together shortly after, so holding an arrow key
  // or dragging a divider does not rewrite the config file on every step. A failed write reloads the saved values.
  const queued = useRef<Partial<Prefs>>({})
  const flushTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Shown in the settings dialog so the user can see that a change has reached the config file.
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const flush = useCallback(async () => {
    clearTimeout(flushTimer.current)
    const batch = queued.current
    if (!Object.keys(batch).length) return
    queued.current = {}
    try {
      const result = await api.manage({ op: 'prefs', prefs: batch })
      // Fields changed again while this write was running stay as the user left them.
      set({ ...result, prefs: { ...result.prefs, ...queued.current } })
      setSaveState(Object.keys(queued.current).length ? 'saving' : 'saved')
    } catch (e) {
      problem(e)
      setSaveState('failed')
      queued.current = {}
      api.manage({ op: 'load' }).then(set, () => {})
    }
  }, [problem])
  function save(prefs: Partial<Prefs>) {
    queued.current = { ...queued.current, ...prefs }
    setSaveState('saving')
    set((s) => (s ? { ...s, prefs: { ...s.prefs, ...prefs } } : s))
    clearTimeout(flushTimer.current)
    flushTimer.current = setTimeout(() => void flush(), 250)
  }
  useEffect(() => {
    const onHide = () => void flush()
    window.addEventListener('pagehide', onHide)
    // Closing the window waits for pending preferences to be written first.
    const off = api.onBeforeClose((done) => void flush().finally(done))
    return () => {
      window.removeEventListener('pagehide', onHide)
      off()
    }
  }, [flush])
  /** Runs a change to the look in one step: with transitions off, colours do not drift across the window at different speeds. */
  function swapLook(apply: () => void) {
    const root = document.documentElement
    root.classList.add('view-switching')
    flushSync(apply)
    // Resolve styles while transitions are still off, so none start when the class is removed.
    void root.offsetHeight
    root.classList.remove('view-switching')
  }
  function switchTheme(theme: Prefs['theme']) {
    swapLook(() => {
      save({ theme })
      document.documentElement.dataset.theme = theme
    })
  }
  function switchAccent(accent: Prefs['accent']) {
    swapLook(() => {
      save({ accent })
      document.documentElement.dataset.accent = accent
      if (prefs) applyAccent(document.documentElement, accent, prefs.accentColor)
    })
  }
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
  const width = left ?? prefs?.left ?? 240
  // Last open width: the sidebar body keeps this size while the nav collapses, so text does not reflow.
  const openWidth = useRef(width || 240)
  if (width > 0) openWidth.current = width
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
  // Optional timed Fetch. It runs like a manual one, so progress, logs and errors look the same.
  // With "all repositories" it plans a batch Fetch from fresh summaries; the main process queues it.
  const autoFetch = prefs?.autoFetch ?? 0
  const fetchAll = prefs?.fetchScope === 'all'
  const autoRemote = status?.upstream?.split('/')[0] || status?.remotes[0]?.name
  const batchRef = useRef(runBatch)
  batchRef.current = runBatch
  const stateRef = useRef(state)
  stateRef.current = state
  useEffect(() => {
    if (!autoFetch || (!fetchAll && !autoRemote)) return
    const timer = setInterval(async () => {
      if (!fetchAll) {
        if (!locks.current[id] && current.current === id) void write({ op: 'fetch', remote: autoRemote! })
        return
      }
      const s = stateRef.current
      if (!s || manageLock.current) return
      const fresh = await reloadAll()
      void batchRef.current(
        'fetch',
        planBatch('fetch', s.repos, fresh, s.missing, locks.current).filter((step) => step.command),
        true,
      )
    }, autoFetch * 60000)
    return () => clearInterval(timer)
  }, [autoFetch, autoRemote, fetchAll, id, reloadAll])
  // A folder dropped on the window is offered as a repository; the main process asks the user to confirm.
  useEffect(() => {
    const onDrop = (e: Event) => void manage({ op: 'addPath', path: (e as CustomEvent<string>).detail })
    window.addEventListener('nova:drop', onDrop)
    return () => window.removeEventListener('nova:drop', onDrop)
  }, [])
  // Ctrl + wheel changes the interface font size one step at a time.
  const fontRef = useRef(13)
  fontRef.current = prefs?.font ?? 13
  useEffect(() => {
    const onZoom = (e: Event) => {
      const next = Math.max(12, Math.min(18, fontRef.current + (e as CustomEvent<number>).detail))
      if (next === fontRef.current) return
      fontRef.current = next
      document.documentElement.style.fontSize = next + 'px'
      save({ font: next })
      notify({ message: '界面字号 {px}px', vars: { px: next } })
    }
    window.addEventListener('nova:zoom', onZoom)
    return () => window.removeEventListener('nova:zoom', onZoom)
  }, [])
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
  const paletteCommands: PaletteCommand[] = [
    { label: '刷新状态', keys: keyLabel('refresh').split(' / ')[0], run: doRefresh },
    { label: '打开设置', keys: keyLabel('settings'), run: () => show('设置') },
    { label: '查看快捷键', keys: keyLabel('help'), run: () => show('快捷键') },
    { label: '查看操作日志', run: () => show('操作日志') },
    { label: '仓库总览', hint: '所有仓库的状态和批量操作', keys: keyLabel('overview'), run: () => setOverview(true) },
    { label: '扫描文件夹添加仓库…', run: () => manage({ op: 'scan' }) },
    ...(status?.branches.length ? [{ label: '比较分支…', hint: '查看两个分支各自独有的提交和文件差异', run: () => compare() }] : []),
    { label: '打开本地仓库…', keys: keyLabel('open'), run: () => manage({ op: 'add' }) },
    { label: '初始化新仓库…', run: () => manage({ op: 'init' }) },
    ...(status
      ? ([
          { label: '切换到工作区', keys: keyLabel('changes'), run: () => switchView('changes') },
          { label: '切换到历史', keys: keyLabel('history'), run: () => switchView('history') },
          { label: '切换到概况', keys: keyLabel('insights'), run: () => switchView('insights') },
          // The commands for the commit(s) focused or picked in the open history; unusable ones say why.
          ...(view === 'history'
            ? (() => {
                const open = activeHistory()
                return open
                  ? contextCommands(open.shared, open.commits).map((c) => ({
                      label: c.label,
                      keys: c.keys,
                      hint: c.disabled,
                      run: c.disabled ? () => notify({ message: c.disabled! }) : c.run,
                    }))
                  : []
              })()
            : []),
          { label: '在外部编辑器中打开仓库', run: () => manage({ op: 'openEditor', id }) },
          { label: '在终端中打开仓库', run: () => manage({ op: 'openTerminal', id }) },
          {
            label: '找回丢弃的更改…',
            hint: '恢复丢弃的文件和选中行',
            run: () => {
              switchView('history')
              askRecovery('trash')
            },
          },
          {
            label: '找回丢失的提交…',
            hint: '被重置、改写或随分支删除的提交',
            run: () => {
              switchView('history')
              askRecovery('lost')
            },
          },
          { label: '新建分支…', keys: keyLabel('newBranch'), run: () => branchPrompt(prompt, write, localNames) },
          ...(status.changes.length
            ? [{ label: '储藏全部更改…', keys: keyLabel('stash'), run: () => stashPrompt(prompt, write, true) }]
            : []),
          ...(status.remotes.length
            ? [
                { label: 'Fetch', hint: '获取远程更新', run: () => void write({ op: 'fetch', remote: autoRemote! }) },
                { label: 'Pull', hint: pullHint, run: () => void write({ op: 'pull', remote: autoRemote! }) },
                { label: 'Push', hint: '推送当前分支', run: () => void write({ op: 'push', remote: autoRemote! }) },
              ]
            : []),
          ...status.branches
            .filter((b) => !b.remote && (status.detached || b.name !== status.branch))
            .map((b) => {
              // Same as the sidebar: a branch checked out in another worktree opens that worktree,
              // and uncommitted changes ask whether to carry or stash them.
              const elsewhere = status.worktrees.find((w) => !w.current && w.branch === b.name)
              return elsewhere
                ? {
                    label: '打开工作树 {branch}',
                    labelVars: { branch: b.name },
                    hint: elsewhere.path,
                    run: () => void manage({ op: 'openWorktree', id, path: elsewhere.path }),
                  }
                : {
                    label: '切换分支 {branch}',
                    labelVars: { branch: b.name },
                    hint: '分支',
                    run: () => switchBranch(prompt, write, status, b.name),
                  }
            }),
          // After a check of the remotes the hint says which tags they lack, so typing it filters on it.
          ...(status.tags.length && status.remotes.length
            ? [{ label: '检查标签是否已推送', hint: '询问每个远程是否已有这些标签', run: () => void checkTags() }]
            : []),
          ...status.tags.map((x) => ({
            label: '查看标签 {name}',
            labelVars: { name: x.name },
            hint: tagRemotes.unpushed ? (tagRemotes.unpushed.has(x.name) ? '未推送的标签' : '已推送的标签') : '标签',
            run: () => revealCommit(x.hash),
          })),
        ] satisfies PaletteCommand[])
      : []),
    ...byRecent(state?.repos ?? [])
      .filter((r) => r.id !== id)
      .map((r) => ({
        label: '切换仓库 {name}',
        labelVars: { name: r.name },
        hint: r.path,
        run: () => void manage({ op: 'visit', id: r.id }),
      })),
  ]
  /** What fills the window beside the sidebar. */
  const open = overview && state ? 'overview' : comparing?.id === id && status ? 'compare' : status && prefs ? 'workspace' : 'welcome'
  const remoteOps = [
    { op: 'fetch', label: 'Fetch', icon: CloudDownload, count: 0, hint: '获取远程更新，不修改工作区' },
    { op: 'pull', label: 'Pull', icon: ArrowDownToLine, count: status?.behind ?? 0, hint: pullHint },
    { op: 'push', label: 'Push', icon: ArrowUpFromLine, count: status?.ahead ?? 0, hint: '推送当前分支' },
  ] as const
  return (
    <LangProvider value={lang}>
      <Ui.Provider value={ui}>
        <header className="bar" aria-label={t('仓库工具栏')}>
          <Logo />
          <button
            title={t('切换侧栏 ({keys})', { keys: keyLabel('sidebar') })}
            aria-label={t('切换侧栏')}
            aria-pressed={width > 0}
            onClick={() => save({ left: width ? 0 : 240 })}
          >
            <PanelLeft />
          </button>
          <button
            className="repo"
            title={active?.path ?? t('选择仓库')}
            aria-label={t('当前仓库 {name}，切换仓库', { name: active?.name ?? '未选择' })}
            data-switcher-trigger
            aria-haspopup="dialog"
            aria-expanded={!!switcher}
            onClick={toggleSwitcher}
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
            disabled={!state?.version}
            onClick={() => setOverview((o) => !o)}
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
            onClick={doRefresh}
          >
            <RefreshCw />
          </button>
          <button
            title={t('命令面板 ({keys})', { keys: keyLabel('palette') })}
            aria-label={t('命令面板')}
            onClick={() => setPalette(true)}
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
          <WindowControls onError={fail} />
        </header>
        <ProgressLine busy={!!busy} id={managing ? '' : id} />
        {(error || state?.warning) && (
          <div className="alert" role="alert">
            <AlertCircle />
            <span className="selectable">
              <T>{error || state?.warning || ''}</T>
            </span>
            {error && (
              <button className="secondary" onClick={() => show('操作日志')}>
                <T>查看日志</T>
              </button>
            )}
            {id && !status && /safe\.directory|dubious ownership/i.test(error) && (
              <button className="secondary" onClick={() => manage({ op: 'trust', id })}>
                <T>信任此目录</T>
              </button>
            )}
            {id && !status && (
              <button className="secondary" onClick={() => manage({ op: 'locate', id })}>
                <T>重新定位</T>
              </button>
            )}
            <button
              className="secondary"
              onClick={() => {
                show('')
                void manage({ op: 'load' })
              }}
            >
              <T>重试</T>
            </button>
            {error && (
              <button title={t('关闭错误')} aria-label={t('关闭错误')} onClick={() => fail('')}>
                <X />
              </button>
            )}
          </div>
        )}
        <div className="desk">
          {state && (
            <>
              <nav
                className="nav"
                style={{ width }}
                data-collapsed={width === 0 || undefined}
                data-dragging={left !== undefined || undefined}
                inert={width === 0 ? true : undefined}
              >
                <div className="nav-body" style={{ '--open-w': openWidth.current + 'px' } as CSSProperties}>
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
                  />
                </div>
              </nav>
              {width > 0 && (
                <div
                  className="divider"
                  tabIndex={0}
                  role="separator"
                  aria-label={t('调整侧栏')}
                  aria-orientation="vertical"
                  onKeyDown={(e) => {
                    if (['ArrowLeft', 'ArrowRight'].includes(e.key))
                      save({ left: Math.max(180, Math.min(500, width + (e.key === 'ArrowLeft' ? -10 : 10))) })
                  }}
                  onPointerDown={(e) => {
                    const nav = e.currentTarget.previousElementSibling!
                    sidebarDragOrigin.current = e.clientX - nav.getBoundingClientRect().width
                    e.currentTarget.setPointerCapture(e.pointerId)
                  }}
                  onPointerMove={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId))
                      drag(Math.max(180, Math.min(500, Math.round(e.clientX - sidebarDragOrigin.current))))
                  }}
                  onLostPointerCapture={() => {
                    if (left) {
                      save({ left })
                      drag(undefined)
                    }
                  }}
                />
              )}
            </>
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
          fetched={snap?.id === id ? snap.fetched : undefined}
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
        {palette && <Palette commands={paletteCommands} close={() => setPalette(false)} />}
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
window.addEventListener('dragstart', (e) => {
  if ((e.target as Element).closest('img,a,svg')) e.preventDefault()
})
window.addEventListener(
  'wheel',
  (e) => {
    if (!(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    if (e.deltaY) dispatchEvent(new CustomEvent('nova:zoom', { detail: e.deltaY < 0 ? 1 : -1 }))
  },
  { passive: false },
)
// Dropping a folder from Explorer: show a hint while dragging, then hand the path to the app.
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
window.addEventListener('dragenter', (e) => {
  if (hasFiles(e)) document.body.dataset.dropping = ''
})
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault()
})
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) delete document.body.dataset.dropping
})
window.addEventListener('drop', (e) => {
  delete document.body.dataset.dropping
  const file = e.dataTransfer?.files[0]
  if (!file) return
  e.preventDefault()
  const path = api.pathFor(file)
  if (path) dispatchEvent(new CustomEvent('nova:drop', { detail: path }))
})
// Uncaught errors go to the local log file only; the first one is also shown in the session log.
window.addEventListener('error', (e) => {
  api.logError(`${e.message} (${e.filename}:${e.lineno})`)
  addLog(e.message, 'error')
})
window.addEventListener('unhandledrejection', (e) => {
  api.logError('unhandled rejection: ' + errorText(e.reason))
  addLog(errorText(e.reason), 'error')
})
window.addEventListener('contextmenu', (e) => {
  if (!(e.target as Element).closest('input,textarea,.selectable,[contenteditable=true]')) e.preventDefault()
})
// Ctrl+A: native in text fields; inside a focused selectable block (diff, log) it selects only
// that block; anywhere else it does nothing instead of highlighting the whole window.
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== 'KeyA') return
  const target = e.target as HTMLElement
  if (target.closest('input:not([type=checkbox],[type=radio]),textarea,[contenteditable=true]')) return
  e.preventDefault()
  const block = target.closest('.selectable')
  if (!block) return window.getSelection()?.removeAllRanges()
  const range = document.createRange()
  range.selectNodeContents(block)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
})
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
  const list = (e.target as Element).closest('[data-list]')
  if (!list) return
  const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('button:enabled')).filter(
    (b) => b.offsetWidth,
  )
  const i = buttons.indexOf(e.target as HTMLButtonElement)
  if (i >= 0) {
    e.preventDefault()
    const to = i + (e.key === 'ArrowDown' ? 1 : -1)
    // A windowed list holds only the rows near the screen, so wrapping would jump to the wrong end: stop at the edges.
    if (list.hasAttribute('data-windowed')) buttons[to]?.focus()
    else buttons[(to + buttons.length) % buttons.length].focus()
  }
})
// An unfocused window dims its toolbar, like native Windows apps.
const blur = () => (document.documentElement.dataset.blur = '')
const focus = () => delete document.documentElement.dataset.blur
window.addEventListener('blur', blur)
window.addEventListener('focus', focus)
// Vite re-runs this module on a hot update without reloading the page (react-refresh accepts it).
// A second createRoot on the same node makes React remove nodes it no longer owns, and the window
// goes blank, so the first root is kept in the hot data and reused.
const hot = import.meta.hot
const root: Root = (hot?.data.root as Root | undefined) ?? createRoot(document.getElementById('root')!)
if (hot) hot.data.root = root
root.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
)
