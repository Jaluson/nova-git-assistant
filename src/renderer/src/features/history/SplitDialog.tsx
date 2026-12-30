// Dialogs of the rewrite menu that need more than a form: splitting a commit by files, and picking the
// commit another one is folded into. They are opened through `requestDialog` and drawn by one `RewriteHost`.
import { useContext, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { IconClose, IconPlus, IconSparkle } from '@/icons'
import type { Commit, DetailFile } from '@shared/ipc'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { Dialog, Leave } from '@/ui/Dialog'
import { Select } from '@/ui/Select'
import { tip } from '@/ui/Tooltip'
import { useRead } from '@/git/useRead'
import { AiPanel } from '@/git/AiPanel'
import { liveJson } from '@/git/partial'
import { subjectOf } from '@/git/commitMessage'
import { PathLabel } from '@/git/PathLabel'
import { type Shared, short } from './types'

export const MIN_GROUPS = 2
export const MAX_GROUPS = 20

// ------------------------------------------------------------------ requests
type Request =
  | { kind: 'split'; commit: Commit }
  | { kind: 'fixup'; commit: Commit; targets: Commit[]; choose: (target: Commit) => void }

let current: Request | undefined
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Opens a dialog. False when no `RewriteHost` is mounted (the caller then says it is not possible here). */
export function requestDialog(request: Request): boolean {
  if (!listeners.size) return false
  current = request
  emit()
  return true
}
const close = () => {
  current = undefined
  emit()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** Draws the dialogs `requestDialog` opens. Render it once in the history view. */
export function RewriteHost({ shared }: { shared: Shared }) {
  const request = useSyncExternalStore(subscribe, () => current)
  if (!request) return null
  return request.kind === 'split' ? (
    <SplitDialog key={request.commit.hash} shared={shared} commit={request.commit} close={close} />
  ) : (
    <FixupPicker key={request.commit.hash} commit={request.commit} targets={request.targets} choose={request.choose} close={close} />
  )
}

// -------------------------------------------------------------------- split

/** Why the grouping cannot be split yet, or '' (Chinese, shown under the groups). */
export function splitError(groups: { message: string }[], assign: number[]): string {
  if (groups.length < MIN_GROUPS) return '至少要拆成 2 个提交'
  if (groups.length > MAX_GROUPS) return '最多拆成 20 个提交'
  const empty = groups.findIndex((_, g) => !assign.includes(g))
  if (empty >= 0) return '每个提交至少要有一个文件'
  if (groups.some((g) => !g.message.trim())) return '每个提交都要填写说明'
  return ''
}

/** Splits a commit of the current branch into one commit per group of files. */
export function SplitDialog({ shared, commit, close }: { shared: Shared; commit: Commit; close: () => void }) {
  const t = useTx()
  const primary = useTxPrimary()
  const { data, message } = useRead(shared.id, shared.status, { op: 'detail', hash: commit.hash }, 'rows')
  const files: DetailFile[] = useMemo(() => data?.files ?? [], [data])
  /** The messages as edited; until then the first new commit has the whole message of the original, trailers too. */
  const [edited, setEdited] = useState<string[]>()
  const messages = edited ?? [data?.message || commit.subject, '']
  const setMessages = (change: (all: string[]) => string[]) => setEdited((all) => change(all ?? messages))
  // The group of each file, by index into `files`; every file starts in the first group.
  const [assign, setAssign] = useState<number[]>([])
  const groupOf = (i: number) => Math.min(assign[i] ?? 0, messages.length - 1)
  const assigned = files.map((_, i) => groupOf(i))
  const problem = splitError(messages.map((m) => ({ message: m })), assigned)
  const [touched, touch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [advising, advise] = useState(false)
  const leave = useContext(Leave)
  const head = shared.status.head

  const addGroup = () => setMessages((m) => (m.length < MAX_GROUPS ? [...m, ''] : m))
  const removeGroup = (g: number) => {
    if (messages.length <= MIN_GROUPS) return
    setMessages((m) => m.filter((_, i) => i !== g))
    // Files of the removed group go to the one before it; later groups shift down.
    setAssign(() => assigned.map((a) => (a === g ? Math.max(0, g - 1) : a > g ? a - 1 : a)))
  }
  /** Takes over the suggested commits; a file none of them names stays with the first. */
  const adopt = (groups: { message: string; files: string[] }[]) => {
    setEdited(groups.map((g) => g.message))
    setAssign(files.map((f) => Math.max(0, groups.findIndex((g) => g.files.includes(f.path)))))
    advise(false)
  }
  async function submit() {
    touch(true)
    if (problem || !head || busy) return
    setBusy(true)
    const result = await shared.write({
      op: 'splitCommit',
      hash: commit.hash,
      head,
      groups: messages.map((m, g) => ({
        files: files.filter((_, i) => assigned[i] === g).map((f) => f.path),
        message: m.trim(),
      })),
    })
    setBusy(false)
    if (result !== null) leave(close)
  }

  return (
    <Dialog title="拆分提交 {hash}" vars={{ hash: short(commit.hash) }} close={close}>
      <form
        className="pad hx-split"
        data-testid="split-dialog"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p>
          <T>把这个提交的文件分到几个新提交里，每个提交填写说明。所有文件合起来和原提交完全一致，工作区不受影响。</T>
        </p>
        {message ||
          (!data ? null : (
            <>
              <fieldset className="hx-split-groups">
                <legend>
                  <T>新提交（从旧到新）</T>
                </legend>
                {messages.map((m, g) => (
                  <div key={g} className="hx-split-group">
                    <span className="hx-split-n" aria-hidden="true">
                      {g + 1}
                    </span>
                    <textarea
                      rows={1}
                      aria-label={t('第 {n} 个提交的说明', { n: g + 1 })}
                      placeholder={primary('说明')}
                      value={m}
                      maxLength={65536}
                      aria-invalid={(touched && !m.trim()) || undefined}
                      onChange={(e) => setMessages((all) => all.map((x, i) => (i === g ? e.target.value : x)))}
                    />
                    <small>
                      <T vars={{ count: assigned.filter((a) => a === g).length }}>{'{count} 个文件'}</T>
                    </small>
                    <button
                      type="button"
                      className="hx-icon"
                      disabled={messages.length <= MIN_GROUPS}
                      aria-label={t('删除第 {n} 个提交', { n: g + 1 })}
                      {...tip(t('删除第 {n} 个提交', { n: g + 1 }))}
                      onClick={() => removeGroup(g)}
                    >
                      <IconClose aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button type="button" className="secondary" disabled={messages.length >= MAX_GROUPS} onClick={addGroup}>
                  <IconPlus aria-hidden="true" />
                  <T>再加一个提交</T>
                </button>
              </fieldset>
              <div className="ai-actions">
                <button type="button" className="secondary" disabled={files.length < 2} onClick={() => advise(true)}>
                  <IconSparkle aria-hidden="true" />
                  <T>AI 建议分组</T>
                </button>
              </div>
              {advising && (
                <AiPanel
                  title="AI 拆分建议"
                  request={(job) => ({ op: 'split', repo: shared.id, hash: commit.hash, job })}
                  close={() => advise(false)}
                  live={liveJson}
                  result={(reply) => (
                    <>
                      {reply.reason && <div className="ai-text selectable">{reply.reason}</div>}
                      {!!reply.groups?.length && (
                        <>
                          <ol className="ai-plan selectable">
                            {reply.groups.map((g, i) => (
                              <li key={i}>
                                <strong>{subjectOf(g.message)}</strong>
                                <small>{g.files.join('、')}</small>
                              </li>
                            ))}
                          </ol>
                          <div className="ai-actions">
                            <button type="button" className="secondary" onClick={() => adopt(reply.groups!)}>
                              <T>采用</T>
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  )}
                />
              )}
              <ul className="hx-split-files" aria-label={t('文件分组')}>
                {files.map((f, i) => (
                  <li key={f.path}>
                    <PathLabel path={f.path} oldPath={f.oldPath} />
                    <Select
                      label={t('{path} 放进哪个提交', { path: f.path })}
                      value={assigned[i]!}
                      options={messages.map((_, g) => ({ value: g, label: t('第 {n} 个', { n: g + 1 }) }))}
                      onChange={(group) => setAssign(assigned.map((a, j) => (j === i ? group : a)))}
                    />
                  </li>
                ))}
              </ul>
              {touched && problem && (
                <small className="field-error" role="alert">
                  <T>{problem}</T>
                </small>
              )}
            </>
          ))}
        <footer>
          <button type="button" className="secondary" onClick={() => leave(close)}>
            <T>取消</T>
          </button>
          <button className="primary" disabled={!data || busy || (touched && !!problem)} aria-busy={busy || undefined}>
            {busy && <span className="spinner" aria-hidden="true" />}
            <T>拆分</T>
          </button>
        </footer>
      </form>
    </Dialog>
  )
}

// -------------------------------------------------------------------- fixup

/** Picks the older commit another one is folded into (a fixup). */
export function FixupPicker({
  commit,
  targets,
  choose,
  close,
}: {
  commit: Commit
  targets: Commit[]
  choose: (target: Commit) => void
  close: () => void
}) {
  const [picked, setPicked] = useState(targets[0]!.hash)
  const leave = useContext(Leave)
  const name = useId()
  const t = useTx()
  return (
    <Dialog title="把 {hash} 并入到…" vars={{ hash: short(commit.hash) }} close={close}>
      <form
        className="pad"
        data-testid="fixup-picker"
        onSubmit={(e) => {
          e.preventDefault()
          const target = targets.find((c) => c.hash === picked)
          leave(() => {
            close()
            if (target) choose(target)
          })
        }}
      >
        <p>
          <T vars={{ subject: commit.subject }}>{'“{subject}”会并入所选提交，它自己的说明不保留。'}</T>
        </p>
        <div className="hx-fixup-list" role="radiogroup" aria-label={t('目标提交')}>
          {targets.map((c) => (
            <label key={c.hash} className="hx-fixup-item" data-picked={c.hash === picked || undefined}>
              <input
                type="radio"
                name={name}
                value={c.hash}
                checked={c.hash === picked}
                onChange={() => setPicked(c.hash)}
                data-autofocus={c.hash === targets[0]!.hash || undefined}
              />
              <code>{short(c.hash)}</code>
              <span {...tip(c.subject)}>{c.subject}</span>
            </label>
          ))}
        </div>
        <footer>
          <button type="button" className="secondary" onClick={() => leave(close)}>
            <T>取消</T>
          </button>
          <button className="primary">
            <T>并入</T>
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
