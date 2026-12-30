import { scrollEdges } from '@/motion/edges'
import { type MouseEvent, type ReactNode,useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Glyph } from '@/icons'
import type { Commit } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { writeStored } from '@/lib/persist'
import { useHeld } from '@/motion/held'
import { morphFrom, useMorph } from '@/motion/morph'
import { ClearButton } from '@/ui/EmptyState'
import { grouped, type Options } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import { branchPrompt } from '@/git/prompts/branch'
import { type HistoryPanel, type Layout } from '@/git/context'
import { Ui } from '@/git/services'
import { blank, buildActive, type Filters, looksLikeHash, regexProblem, savedFilters } from '@/git/filters'
import { refsKey, useRead, useReadyCommit } from '@/git/useRead'
import { ipcError } from '@/git/useTagRemotes'
import { NoResultsArt, NoFileArt, NoCommitsArt } from '@/art'
import type { Shared } from './types'
import { useDisplayPrefs } from './displayPrefs'
import { reachable } from './commitReach'
import { useSelection } from './selection'
import { setActiveHistory } from './active'
import type { HistoryKeyId } from './keys'
import { keyedEntry } from './commitActions'
import { CommitCompare } from './CommitCompare'
import { FileHistory } from './FileHistory'
import { LineHistory } from './LineHistory'
import { Blame } from './Blame'
import { RebasePanel } from './RebasePanel'
import { RangeDiff } from './RangeDiff'
import { CommitDetail, type ViewedFile } from './CommitDetail'
import { CrossHistory } from './CrossHistory'
import { HistoryToolbar } from './HistoryToolbar'
import { UndoLog } from './UndoLog'
import { IgnoredPanel } from './IgnoredPanel'
import { HistoryList } from './HistoryList'
import { BatchBar } from './BatchBar'
import { UnmergedSection } from './UnmergedSection'
import { ToTop } from './ToTop'
import { RewriteHost } from './SplitDialog'

/** Runs `run` once for each new `ask` object, also for one that came while the view was out of sight; `done` is one already met. */
function useAsked<A extends object>(ask: A | undefined, run: (ask: A) => void, done?: A) {
  const met = useRef(done)
  useEffect(() => {
    if (!ask || met.current === ask) return
    met.current = ask
    run(ask)
  })
}

export function HistoryView({
  layout,
  scope,
  setScope,
  reveal,
  request,
  refilter,
  openChanges,
  onBlank,
  refresh,
  repos = [],
  openCommit,
  ...shared
}: Shared & {
  layout: Layout
  /** Makes the right-click handler of blank space, with the menu those items are in. */
  onBlank: (items: () => Options) => (e: MouseEvent) => void
  refresh: () => void
  /** Branches the commits are limited to (not saved with the filters). */
  scope?: string[]
  setScope?: (names?: string[]) => void
  /** A commit to select and scroll to; each new object asks again, even for the same commit. */
  reveal?: { hash: string }
  /** A panel to open in the detail column; each new object asks again. */
  request?: { panel: HistoryPanel }
  /** Filters to take over in place of the current ones; each new object asks again. */
  refilter?: { filters: Filters }
  /** Opens the working tree's changes (the "uncommitted changes" row). */
  openChanges?: () => void
  /** Every repository there is, for a search across several of them. */
  repos?: { id: string; name: string }[]
  /** Opens another repository's history at one of its commits. */
  openCommit?: (repo: string, hash: string) => void
}) {
  const { id, status } = shared
  const t = useTx()
  const morph = useMorph()
  const ui = useContext(Ui)!
  const [saved] = useState(() => savedFilters(id))
  const [display, setDisplay] = useDisplayPrefs(id)
  // The panels opened one from another (Blame, then the history of some of its lines): closing one goes back a step.
  const [panels, setPanels] = useState<HistoryPanel[]>([])
  const panel: HistoryPanel = panels.at(-1) ?? { kind: 'detail' }
  /** Opens a panel over the current one; the commit detail closes them all. */
  const setPanel = (next: HistoryPanel) => setPanels((stack) => (next.kind === 'detail' ? [] : [...stack, next]))
  const closePanel = () => setPanels((stack) => stack.slice(0, -1))
  /** A panel (Blame, comparison, rebase…) enlarged over the list; closing the last panel ends it. */
  const [full, setFull] = useState(false)
  useEffect(() => {
    if (panel.kind === 'detail') setFull(false)
  }, [panel.kind])
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [input, setInput] = useState(saved)
  // Another choice of branches starts from the first page, as a moved ref does.
  const refs = refsKey(status) + (scope?.join() ?? '')
  const [page, update] = useState<{ filters: Filters; refs: string; previous: Commit[] }>({
    filters: saved,
    refs,
    previous: [],
  })
  const [selected, select] = useState('')
  // A commit that is not in the loaded pages (a parent, or a hash typed into the search) is read on its own.
  const [single, setSingle] = useState<Commit>()
  const [jumpError, setJumpError] = useState('')
  const wanted = useRef('')
  /**
   * `keep`: also hold a loaded commit as the single pick, so a list that reloads under a search does not blank the detail.
   * `guess`: a short word that may be a hash and may be a word, so finding no commit is nothing to report.
   */
  const choose = (hash: string, keep = false, guess = false) => {
    wanted.current = hash
    select(hash)
    setJumpError('')
    const known = hash ? list.find((c) => c.hash === hash) : undefined
    if (!hash || known) return setSingle(keep ? known : undefined)
    window.nova.run(id, { op: 'commitInfo', rev: hash }).then(
      (c) => {
        // Only the latest request may show: an older answer must not replace a newer pick.
        if (wanted.current === hash) setSingle(c)
      },
      (e) => guess || setJumpError(ipcError(e)),
    )
  }
  // Loaded pages are only dropped when HEAD or a ref moved, not when status was merely re-read.
  if (page.refs !== refs) update({ ...page, refs, previous: [] })
  const { filters } = page
  const { data, message, stale, loading } = useRead(
    id,
    status,
    {
      op: 'history',
      query: filters.query,
      skip: page.previous.length,
      ...(filters.author && { author: filters.author }),
      ...(filters.path && { path: filters.path }),
      ...(filters.days && { days: filters.days }),
      ...(filters.since && { since: filters.since }),
      ...(filters.until && { until: filters.until }),
      ...(filters.current && { current: true }),
      ...(scope?.length ? { refs: scope } : {}),
      ...(filters.query && filters.scope !== 'message' && { scope: filters.scope }),
      ...(filters.query && filters.regex && { regex: true }),
      ...(filters.query && filters.caseSensitive && { caseSensitive: true }),
      ...(display.firstParent && { firstParent: true }),
      ...(!scope?.length && !filters.current && display.hidden.length && { hidden: display.hidden }),
    },
    'rows',
  )
  /** Searching more than the repository on screen: the results are then one list by date, with no graph. */
  const searched = repos.filter((r) => filters.repos.includes(r.id))
  const across = searched.length > 0 && !(searched.length === 1 && searched[0].id === id)
  // The chips: the name of each filter (for its clear button) and the text it shows.
  const active = buildActive(filters, scope)
  // A query shaped like a hash is also looked up as one (whichever branch has it): that commit leads the results.
  const byHash =
    looksLikeHash(filters.query) && single?.hash.startsWith(filters.query.toLowerCase()) ? [single] : []
  // The list on screen. While another search or page is read it stays as it is, with what it was asked for: it must not
  // pass for the plain history (new commits are announced there) before it is. A commit found by its hash is not kept waiting.
  const { value: listed, held, late } = useHeld(
    { data, message, previous: page.previous, query: filters.query, filtered: !!(filters.query || active.length) },
    loading && !byHash.length,
  )
  const list = useMemo(
    () => Array.from(new Map([...byHash, ...listed.previous, ...(listed.data ?? [])].map((c) => [c.hash, c])).values()),
    // byHash is derived from single and the query.
    [listed.previous, listed.data, single, filters.query],
  )
  const loaded = useMemo(() => new Set(list.map((c) => c.hash)), [list])
  // Unknown while the list was read before the latest status (it is refreshing after a write): saying "not on the
  // current branch" then would hide the entries of commits that are. A filter that leaves HEAD out still blocks them.
  const reach = useMemo(
    () => ((stale || held) && !list.some((c) => c.hash === status.head) ? undefined : reachable(list, status.head)),
    [list, status.head, stale, held],
  )
  /** The commit shown before a new list was asked for; the list still on screen has no say in what comes next. */
  const settled = useRef<Commit>(undefined)
  const commit =
    list.find((c) => c.hash === selected) ??
    (single?.hash === selected ? single : undefined) ??
    (held ? settled.current : undefined) ??
    list[0]
  if (!held) settled.current = commit
  const { detailed, late: detailLate } = useReadyCommit(id, commit)
  const order = useMemo(() => list.map((c) => c.hash), [list])
  /** A commit picked in the list shows its detail; the rebase panel stays, so its unsaved plan is not lost. */
  const focusCommit = (hash: string) => {
    if (panel.kind !== 'rebase') setPanel({ kind: 'detail' })
    choose(hash)
  }
  const selection = useSelection(order, commit?.hash ?? '', focusCommit)
  const pickedCommits = useMemo(() => {
    const picked = new Set(selection.current)
    return list.filter((c) => picked.has(c.hash))
  }, [list, selection.current])
  /** Selects a commit (read on its own when it is not loaded), scrolls to it and shows its detail. */
  const goto = (hash: string) => {
    setPanel({ kind: 'detail' })
    setScrollTo({ hash })
    choose(hash)
  }
  /** A commit picked in the unmerged block: brought into view and picked like a row, so a rebase plan stays open. */
  const pickInList = (hash: string) => {
    setScrollTo({ hash })
    focusCommit(hash)
  }
  /** The full ref of a branch name; one the status does not list is an upstream that is gone from its remote. */
  const branchRef = (name: string) => {
    const listed = status.branches.filter((b) => b.name === name)
    return (listed.length && listed.every((b) => !b.remote) ? 'refs/heads/' : 'refs/remotes/') + name
  }
  /** Finds a full ref (branch, remote branch, tag) and goes to the commit it points at. */
  const gotoRev = (rev: string) =>
    window.nova.run(id, { op: 'commitInfo', rev }).then(
      (c) => goto(c.hash),
      (e) => setJumpError(ipcError(e)),
    )
  const shown: Shared = { ...shared, reach, open: setPanel, goto, picked: selection.current }
  // The sidebar (drops on branches) and the command palette act on what is open and picked here.
  useEffect(() => {
    // A search of several repositories shows none of this list, so nothing of it is there to act on.
    setActiveHistory({ shared: shown, commits: across ? [] : pickedCommits.length ? pickedCommits : commit ? [commit] : [] })
  })
  useEffect(() => () => setActiveHistory(undefined), [])
  useEffect(() => scrollEdges(scroller.current), [across])
  useEffect(() => {
    if (across) selection.clear()
  }, [across])
  // Filters asked for from outside. The first ones were saved before this view opened, and it started from them.
  useAsked(refilter, ({ filters }) => apply(filters), refilter)
  // A revealed commit is selected, and its row scrolled into view once it is on the page (it may arrive late).
  const [scrollTo, setScrollTo] = useState<{ hash: string }>()
  const scrolled = useCallback(() => setScrollTo(undefined), [])
  useAsked(reveal, ({ hash }) => {
    // A commit of this repository was asked for: a search of several gives way to its history.
    if (across) apply({ ...filters, repos: [] })
    setScrollTo({ hash })
    choose(hash, true)
  })
  useAsked(request, (asked) => setPanel(asked.panel))
  // A commit that is not on the loaded page is not scrolled to later, when a further page happens to have it.
  useEffect(() => {
    if (scrollTo && data && !loaded.has(scrollTo.hash)) setScrollTo(undefined)
  }, [scrollTo, data, loaded])
  /** `typing`: a search that follows the input box, which keeps what was typed (spaces included). */
  const apply = (next: Filters, typing = false) => {
    const clean = {
      query: next.query.trim(),
      author: next.author.trim(),
      path: next.path.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
      days: next.days,
      since: next.since,
      until: next.until,
      repos: next.repos,
      current: next.current,
      scope: next.scope,
      regex: next.regex,
      caseSensitive: next.caseSensitive,
    }
    if (!typing) setInput(clean)
    writeStored('history:' + id, clean)
    update({ filters: clean, refs, previous: [] })
    // The list stays mounted (so rows can move to their new places), but a new result starts at the top.
    scroller.current?.scrollTo({ top: 0 })
    select('')
    setSingle(undefined)
    setJumpError('')
  }
  // Message and author searches follow the typing; a code search (git log -S/-G over all history) waits for Enter.
  // Answers to older queries are dropped by useRead, so only the latest query's commits show.
  useEffect(() => {
    const q = input.query.trim()
    const same =
      q === filters.query &&
      input.scope === filters.scope &&
      input.regex === filters.regex &&
      input.caseSensitive === filters.caseSensitive
    if (same || input.scope === 'code' || (input.regex && regexProblem(q))) return
    const timer = setTimeout(() => {
      apply(input, true)
      if (!across && looksLikeHash(q)) choose(q, false, q.length < 7)
    }, 350)
    return () => clearTimeout(timer)
    // Only the search box's text and options start a search.
  }, [input.query, input.scope, input.regex, input.caseSensitive])
  /** The search box's Enter: a tag name or loaded hash opens that commit, anything else searches. */
  const submit = () => {
      // An exact tag name, or the start of a loaded commit's hash, opens that commit in the list as it is
      // (no message search). Any other hash is read on its own, whichever branch it is on.
      const q = input.query.trim()
      if (across) return apply(input)
      const target =
        status.tags.find((x) => x.name === q)?.hash ??
        (looksLikeHash(q) ? list.find((c) => c.hash.startsWith(q.toLowerCase()))?.hash : undefined)
      if (target) {
        apply({ ...input, query: '' })
        setScrollTo({ hash: target })
        choose(target, true)
      } else {
        apply(input)
        if (looksLikeHash(q)) choose(q, false, q.length < 7)
      }
  }
  /** The file whose changes the commit details show; `H` and `B` are about it. */
  const onScreen = useRef<ViewedFile>(undefined)
  /** The single-key commands of the history (see shortcuts.ts) the list hands on. */
  const onAction = (key: HistoryKeyId, hashes: string[]) => {
    const commits = hashes.map((h) => list.find((c) => c.hash === h) ?? (single?.hash === h ? single : undefined))
    const known = commits.filter((c): c is Commit => !!c)
    const target = known[0]
    switch (key) {
      case 'historySearch':
        return root.current?.querySelector<HTMLInputElement>('[data-testid="history-search"]')?.focus()
      case 'historyClear':
        return closePanel()
      case 'historyHead':
        return status.head && goto(status.head)
      case 'historyPeek':
        return target && (setPanel({ kind: 'detail' }), choose(target.hash))
      case 'historyUndo':
        return void undoLatest()
      case 'historyFile':
      case 'historyBlame': {
        // These need a file: the path filter's, else the one open in the details of the commit the key was pressed on.
        const seen = onScreen.current
        const usable = seen && seen.hash === target?.hash && !(seen.deleted && key === 'historyBlame')
        const path = filters.path || (usable ? seen.path : '')
        if (!path) return setJumpError(t('先用路径筛选选定一个文件'))
        return setPanel({ kind: key === 'historyFile' ? 'fileHistory' : 'blame', path, hash: target?.hash })
      }
      default: {
        if (!known.length) return
        const entry = keyedEntry(shown, known, key)
        if (!entry) return
        if (entry.reason) return setJumpError(t(entry.reason))
        entry.run()
      }
    }
  }
  /** Undoes the newest entry of the operation log (the main process confirms and shows what moves). */
  const undoLatest = async () => {
    try {
      const latest = (await window.nova.run(id, { op: 'undoLog' })).find((e) => e.step === 'undo')
      if (!latest) return setJumpError(t('没有可撤销的操作'))
      if (!latest.undoable) return setJumpError(t(latest.reason ?? '这次操作已无法撤销'))
      await shared.write({ op: 'undo', id: latest.id })
    } catch (e) {
      setJumpError(ipcError(e))
    }
  }
  const onJump = (to: { kind: 'head' | 'upstream' | 'branch' | 'date'; value?: string }) => {
    setJumpError('')
    if (to.kind === 'head') return status.head ? goto(status.head) : setJumpError(t('还没有提交'))
    if (to.kind === 'upstream') return status.upstream && void gotoRev(branchRef(status.upstream))
    if (to.kind === 'branch') return to.value && void gotoRev(branchRef(to.value))
    // A date: the newest loaded commit made that day or before it.
    const end = Date.parse(to.value + 'T23:59:59')
    const hit = list.find((c) => Date.parse(c.date) <= end)
    if (hit) goto(hit.hash)
    else setJumpError(t('已加载的提交里没有这一天或更早的，请先加载更多'))
  }
  const { filtered } = listed
  /** The blank space of the list: what concerns the history as a whole. */
  const blankItems = (): Options =>
    grouped(
      status.head ? [['回到 HEAD', () => onJump({ kind: 'head' })]] : [],
      // A repository without a commit has nothing to start a branch from.
      status.head
        ? [['新建分支…', () => branchPrompt(shared.prompt, shared.write, status.branches.filter((b) => !b.remote).map((b) => b.name))]]
        : [],
      filtered ? [['清除搜索和筛选', () => apply(blank)]] : [],
      [['刷新', refresh]],
    )
  /** The detail column: the selected commit, or the panel opened over it. */
  function detailColumn(): ReactNode {
    const close = closePanel
    switch (panel.kind) {
      case 'compare':
        return <CommitCompare shared={shown} from={panel.from} to={panel.to} close={close} />
      case 'fileHistory':
        return <FileHistory shared={shown} path={panel.path} hash={panel.hash} close={close} />
      case 'lineHistory':
        return <LineHistory shared={shown} path={panel.path} from={panel.from} to={panel.to} hash={panel.hash} close={close} />
      case 'blame':
        return <Blame shared={shown} path={panel.path} hash={panel.hash} close={close} />
      case 'rebase':
        return <RebasePanel key={panel.from} shared={shown} from={panel.from} close={close} />
      case 'rangeDiff':
        return <RangeDiff shared={shown} base={panel.base} before={panel.before} after={panel.after} close={close} />
    }
    return detailed ? (
      <CommitDetail
        key={detailed.hash}
        commit={detailed}
        passing={detailed !== commit}
        late={detailLate}
        loaded={loaded}
        choose={choose}
        shared={shown}
        viewing={(file) => (onScreen.current = file)}
        byAuthor={(author) => apply({ ...filters, author })}
        children={list.filter((c) => c.parents.includes(detailed.hash)).map((c) => c.hash)}
        locate={(name, kind) =>
          void gotoRev({ branch: 'refs/heads/', remote: 'refs/remotes/', tag: 'refs/tags/' }[kind] + name)
        }
      />
    ) : (
      <div className="ws-empty">
        {!message && <NoFileArt />}
        <span>{message ? <T>正在读取历史…</T> : <T>选择提交查看详情</T>}</span>
      </div>
    )
  }
  return layout(
    <div className="hx-root" ref={root}>
      <HistoryToolbar
        input={input}
        setInput={setInput}
        filters={filters}
        active={active}
        apply={apply}
        setScope={setScope}
        scope={scope}
        repos={repos}
        loadAuthors={() => window.nova.run(id, { op: 'authors', self: true })}
        submit={submit}
        display={display}
        setDisplay={setDisplay}
        branches={status.branches}
        upstream={status.upstream}
        onJump={onJump}
        extra={
          <>
            <IgnoredPanel shared={shown} gotoBranch={(name) => void gotoRev(branchRef(name))} />
            <UndoLog shared={shown} />
          </>
        }
      />
      {jumpError && (
        <div ref={morph} className="ws-note ws-error selectable" role="alert">
          <span>{jumpError}</span>
        </div>
      )}
      {across ? (
        <CrossHistory
          repos={searched}
          moved={refs}
          command={{
            op: 'history',
            query: filters.query,
            skip: 0,
            byDate: true,
            ...(filters.author && { author: filters.author }),
            ...(filters.path && { path: filters.path }),
            ...(filters.days && { days: filters.days }),
            ...(filters.since && { since: filters.since }),
            ...(filters.until && { until: filters.until }),
            ...(filters.current && { current: true }),
            ...(scope?.length ? { refs: scope } : {}),
            ...(filters.query && filters.scope !== 'message' && { scope: filters.scope }),
            ...(filters.query && filters.regex && { regex: true }),
            ...(filters.query && filters.caseSensitive && { caseSensitive: true }),
          }}
          open={(repo, hash) => {
            if (repo !== id) return openCommit?.(repo, hash)
            apply({ ...filters, repos: [] })
            goto(hash)
          }}
        />
      ) : (
        <>
        <UnmergedSection shared={shown} hidden={display.hidden} selected={commit?.hash} choose={pickInList} />
        <div
          className="ws-scroll hx-list-scroll"
          ref={scroller}
          tabIndex={-1}
          data-late={late || undefined}
          data-edges
          data-divider
          onContextMenu={onBlank(blankItems)}
        >
          <HistoryList
            list={list}
            selected={commit?.hash}
            choose={focusCommit}
            shared={shown}
            needle={listed.query}
            scrollTo={scrollTo}
            scrolled={scrolled}
            selection={selection}
            display={display}
            onOpenWip={openChanges}
            filtered={filtered}
            keyScope={root}
            onAction={onAction}
          />
          {/* A further page is announced below the rows, which stay anyway. */}
          {(page.previous.length ? message : listed.message) ||
            (!list.length ? (
              <div className="ws-empty">
                {filtered ? <NoResultsArt /> : <NoCommitsArt />}
                <strong>{filtered ? <T>没有匹配的提交</T> : <T>暂无提交</T>}</strong>
                <span>
                  {filtered ? (
                    listed.query ? (
                      <T vars={{ query: listed.query }}>{'未找到包含“{query}”的提交信息。'}</T>
                    ) : (
                      <T>没有符合筛选条件的提交。</T>
                    )
                  ) : (
                    <T>完成第一次提交后会显示在这里。</T>
                  )}
                </span>
                {filtered && (
                  <ClearButton label="清除搜索和筛选" clear={() => apply(blank)} />
                )}
              </div>
            ) : listed.data?.length === 50 ? (
              <button className="ws-more" disabled={held} onClick={() => update({ ...page, previous: list })}>
                <T>加载更多提交</T>
              </button>
            ) : (
              <div className="ws-end">
                <span>
                  <T vars={{ count: list.length }}>{'已显示全部 {count} 个提交'}</T>
                </span>
              </div>
            ))}
        </div>
        {/* Beside the list, not in it: the fade at the list's edge would take the button with it. */}
        <ToTop scroller={scroller} />
        </>
      )}
      {!across && pickedCommits.length > 1 && <BatchBar ref={morph} shared={shown} commits={pickedCommits} clear={selection.clear} />}
      <RewriteHost shared={shown} />
    </div>,
    <>
      {detailColumn()}
      {panel.kind !== 'detail' && (
        <button
          className="ws-tool hx-full"
          {...tip(full ? t('还原面板大小') : t('放大到整个视图'))}
          aria-label={full ? t('还原面板大小') : t('放大到整个视图')}
          aria-pressed={full}
          onClick={(e) => {
            const pane = e.currentTarget.closest<HTMLElement>('.ws-detail')!
            const from = pane.getBoundingClientRect()
            flushSync(() => setFull(!full))
            morphFrom(pane, from)
          }}
        >
          <Glyph name={full ? 'minimize' : 'maximize'} />
        </button>
      )}
    </>,
    { alone: across, full: !across && full && panel.kind !== 'detail', bare: panel.kind === 'detail' && !!detailed && ui.prefs.historyLayout === 'bottom' },
  )
}
