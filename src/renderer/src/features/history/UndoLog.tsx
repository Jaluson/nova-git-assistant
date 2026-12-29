// The operation log: a toolbar button and the panel it opens, with an undo for every entry, and beside it the
// tabs that bring back discarded changes and lost commits.
import { IconArrowRight, IconEye, IconHistory, IconTrash, IconTurnBack } from '@/icons'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { UndoEntry } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { fullTime } from '@/lib/format'
import { stagger } from '@/motion/list'
import { useSwap } from '@/motion/swap'
import { Segmented } from '@/ui/Segmented'
import { EmptyState } from '@/ui/EmptyState'
import { SkeletonRows } from '@/ui/Skeleton'
import { Ago } from '@/ui/Ago'
import { tip } from '@/ui/Tooltip'
import { FloatGlass } from '@/ui/Glass'
import { refsKey } from '@/git/useRead'
import { errorText } from '@/git/session'
import { opName } from '@/git/ops'
import { NoLogArt } from '@/art'
import { type Shared, short } from './types'
import { LostList, type RecoveryTab, takeWanted, TrashList } from './Recovery'

/** Entries of these operations moved commits around, so a before/after comparison of the commits makes sense. */
const REWRITES = new Set(['rewrite', 'splitCommit', 'rebase', 'undo', 'commit', 'resetTo', 'undoCommit'])
const SHOWN_REFS = 3

/** The ref an entry's comparison follows: the current branch if it moved, else the first ref with both ends. */
function followed(entry: UndoEntry, branch: string) {
  const both = entry.refs.filter((r) => r.before && r.after && r.before !== r.after)
  return both.find((r) => r.name === 'refs/heads/' + branch || r.name === branch) ?? both[0]
}
const refName = (name: string) => name.replace(/^refs\/heads\//, '')

function Ends({ before, after }: { before: string; after: string }) {
  return (
    <span className="hx-ul-ends">
      {before ? <code>{short(before)}</code> : <T>（新建）</T>}
      <IconArrowRight aria-hidden="true" />
      {after ? <code>{short(after)}</code> : <T>（已删除）</T>}
    </span>
  )
}

export function UndoLog({ shared }: { shared: Shared }) {
  const t = useTx()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<UndoEntry[]>()
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [tab, setTab] = useState<RecoveryTab>('log')
  const body = useRef<HTMLDivElement>(null)
  const shownTab = useSwap(tab, () => body.current?.children)
  /** Counts the writes made here, so the lists read again. */
  const [writes, setWrites] = useState(0)
  const [kept, setKept] = useState(0)
  // Only the newest read may show: an older answer arriving late must not replace it.
  const seq = useRef(0)
  const refs = refsKey(shared.status)

  const load = useCallback(() => {
    const mine = ++seq.current
    window.nova.run(shared.id, { op: 'undoLog' }).then(
      (list) => {
        if (mine !== seq.current) return
        setEntries(list)
        setError('')
      },
      (e) => {
        if (mine === seq.current) setError(errorText(e))
      },
    )
  }, [shared.id])

  // Read when the panel opens, and again after anything moved a ref while it is open.
  useEffect(() => {
    if (open) load()
  }, [open, load, refs])
  useEffect(() => {
    const el = panel.current!
    const toggle = (e: Event) => {
      const next = (e as ToggleEvent).newState === 'open'
      // What was read when it last closed may be stale (a write since then): no buttons until it is read again.
      if (next) setEntries(undefined)
      setOpen(next)
      if (!next) setNote('')
    }
    // The panel hangs under its button, right edges aligned.
    const place = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open') return
      const r = trigger.current!.getBoundingClientRect()
      el.style.top = r.bottom + 6 + 'px'
      el.style.right = Math.max(8, window.innerWidth - r.right) + 'px'
    }
    el.addEventListener('toggle', toggle)
    el.addEventListener('beforetoggle', place)
    return () => {
      el.removeEventListener('toggle', toggle)
      el.removeEventListener('beforetoggle', place)
      // The history was left with the panel open: it is closed when the history shows again.
      if (el.matches(':popover-open')) el.hidePopover()
      setOpen(false)
    }
  }, [])

  // Another part of the app (a notice, the command palette) can ask for one of the tabs.
  useEffect(() => {
    const show = () => {
      const next = takeWanted()
      if (!next) return
      setTab(next)
      if (!panel.current!.matches(':popover-open')) panel.current!.showPopover()
    }
    show()
    addEventListener('nova:recover', show)
    return () => removeEventListener('nova:recover', show)
  }, [])

  async function undo(entry: UndoEntry) {
    setBusy(entry.id)
    setNote('')
    await shared.write({ op: 'undo', id: entry.id })
    setBusy('')
    load()
  }
  async function clear() {
    setBusy('*')
    await shared.write({ op: tab === 'trash' ? 'trashClear' : 'undoClear' })
    setBusy('')
    setWrites((n) => n + 1)
    load()
  }
  async function showChanges(entry: UndoEntry) {
    const ref = followed(entry, shared.status.branch)
    if (!ref || !shared.open) return
    setNote('')
    try {
      // The commits only the old tip has: the oldest of them sits right above the unchanged base.
      const old = await window.nova.run(shared.id, { op: 'compareRange', from: ref.after, to: ref.before })
      const base = old.commits[old.commits.length - 1]?.parents[0]
      if (!base) return setNote('这次操作没有改写提交，没有可比较的内容。')
      shared.open({ kind: 'rangeDiff', base, before: ref.before, after: ref.after })
      panel.current?.hidePopover()
    } catch (e) {
      setNote(errorText(e))
    }
  }

  return (
    <>
      <button
        ref={trigger}
        className="hx-ul-button"
        data-testid="undo-log-button"
        popoverTarget={id}
        aria-label={t('操作记录')}
        {...tip(t('操作记录与找回：撤销操作，恢复丢弃的更改和丢失的提交'))}
      >
        <IconHistory aria-hidden="true" />
      </button>
      <div ref={panel} id={id} popover="auto" className="hx-ul float" data-pop data-testid="undo-log" role="dialog" aria-label={t('操作记录')}>
        <FloatGlass />
        <header className="hx-panel-head">
          <Segmented
            label={t('找回')}
            value={tab}
            onChange={(next) => {
              setTab(next)
              setNote('')
            }}
            options={[
              ['log', <T>操作</T>, t('撤销也会记录，可以再撤销（重做）')],
              ['trash', <T>丢弃的更改</T>],
              ['lost', <T>丢失的提交</T>],
            ]}
          />
          <span className="spacer" />
          {tab !== 'lost' && (
            <button
              className="hx-icon"
              disabled={!(tab === 'log' ? entries?.length : kept) || !!busy}
              onClick={() => void clear()}
              aria-label={tab === 'log' ? t('清空操作记录') : t('清空丢弃的更改')}
              {...tip(tab === 'log' ? t('清空操作记录') : t('清空丢弃的更改'))}
            >
              {busy === '*' ? <span className="spinner" aria-hidden="true" /> : <IconTrash aria-hidden="true" />}
            </button>
          )}
        </header>
        {note && (
          <p className="hx-ul-note" role="status">
            <T>{note}</T>
          </p>
        )}
        <div className="hx-ul-scroll" ref={body}>
          {!open ? null : shownTab === 'trash' ? (
            <TrashList shared={shared} version={writes} changed={() => setWrites((n) => n + 1)} count={setKept} />
          ) : shownTab === 'lost' ? (
            <LostList shared={shared} version={refs} close={() => panel.current?.hidePopover()} />
          ) : error ? (
            <EmptyState
              error
              title={<T>无法读取操作记录</T>}
              text={error}
              action={
                <button className="secondary" onClick={load}>
                  <T>重试</T>
                </button>
              }
            />
          ) : !entries ? (
            <SkeletonRows rows={4} height={48} />
          ) : !entries.length ? (
            <EmptyState icon={<NoLogArt />} title={<T>还没有操作记录</T>} text={<T>提交、合并、变基等会移动分支的操作会记录在这里。</T>} />
          ) : (
            <ul className="hx-ul-list">
              {entries.map((entry, i) => {
                const iso = new Date(entry.time).toISOString()
                const rewrite = REWRITES.has(entry.op) && !!followed(entry, shared.status.branch) && !!shared.open
                return (
                  <li key={entry.id} className="hx-ul-entry" data-testid="undo-entry" data-id={entry.id} data-undoable={entry.undoable} data-step={entry.step} style={stagger(i)}>
                    <div className="hx-ul-main">
                      <strong>
                        <T>{opName(entry.op)}</T>
                      </strong>
                      <time dateTime={iso} {...tip(fullTime(iso))}>
                        <Ago date={iso} />
                      </time>
                    </div>
                    <ul className="hx-ul-refs">
                      {entry.refs.slice(0, SHOWN_REFS).map((r) => (
                        <li key={r.name}>
                          <span className="hx-ul-ref" {...tip(r.name)}>
                            {refName(r.name)}
                          </span>
                          <Ends before={r.before} after={r.after} />
                        </li>
                      ))}
                      {entry.refs.length > SHOWN_REFS && (
                        <li>
                          <small>
                            <T vars={{ count: entry.refs.length - SHOWN_REFS }}>{'另有 {count} 个引用'}</T>
                          </small>
                        </li>
                      )}
                    </ul>
                    {!entry.undoable && entry.reason && (
                      <small className="hx-ul-reason">
                        <T>{entry.reason}</T>
                      </small>
                    )}
                    <div className="hx-ul-actions">
                      {rewrite && (
                        <button className="secondary" onClick={() => void showChanges(entry)}>
                          <IconEye aria-hidden="true" />
                          <T>查看改动</T>
                        </button>
                      )}
                      <button
                        className="secondary"
                        disabled={!entry.undoable || !!busy}
                        {...tip(entry.undoable || !entry.reason ? undefined : t(entry.reason))}
                        aria-label={t(entry.step === 'redo' ? '重做 {op}' : '撤销 {op}', { op: opName(entry.op) })}
                        onClick={() => void undo(entry)}
                      >
                        {busy === entry.id ? <span className="spinner" aria-hidden="true" /> : <IconTurnBack aria-hidden="true" />}
                        {/* Undoing the undo that the redo stack holds is a redo. */}
                        <T>{entry.step === 'redo' ? '重做' : '撤销'}</T>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </>
  )
}
