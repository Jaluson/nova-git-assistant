// The interactive rebase panel: every commit from `from` to HEAD with an action, live preview of
// the new history and its conflicts, and a before/after view once it has run.
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useMorph } from '@/motion/morph'
import { IconChevronDown, IconChevronUp, IconClose, IconGrip, IconPlay, IconSparkle, IconWarn } from '@/icons'
import { ARRANGE_LIMIT } from '@shared/ai'
import type { Commit, RewriteAction, RewritePreview } from '@shared/ipc'
import { REWRITE_STOPPED } from '@shared/results'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { single } from '@/lib/press'
import { useFlipList, useReducedMotion, withExits } from '@/motion/list'
import { EmptyState } from '@/ui/EmptyState'
import { Select } from '@/ui/Select'
import { SkeletonRows } from '@/ui/Skeleton'
import { tip } from '@/ui/Tooltip'
import { errorText } from '@/git/session'
import { AiPanel } from '@/git/AiPanel'
import { liveJson } from '@/git/partial'
import { subjectOf } from '@/git/commitMessage'
import { useUnsaved } from '@/git/unsaved'
import {
  applyPlan,
  exitsOf,
  foldTarget,
  fromCommits,
  isUnchanged,
  type Model,
  moveStep,
  setAction,
  setMessage,
  squashTogether,
  takePreset,
  squashedInto,
  takesMessage,
  toPlan,
  validate,
  withDefaults,
} from './rebaseModel'
import { type Shared, short } from './types'
import { loadRange } from './commitActions'
import { useRowReorder } from './drag'
import { isMerge, misplaced } from '@shared/lineage'
import { RangeDiff } from './RangeDiff'
import { Prediction } from './Prediction'

const ACTION_LABELS: Record<RewriteAction, string> = {
  pick: '保留（pick）',
  reword: '改说明（reword）',
  squash: '压缩（squash）',
  fixup: '并入（fixup）',
  drop: '删除（drop）',
}
const ACTIONS = (Object.keys(ACTION_LABELS) as RewriteAction[]).map((value) => ({ value, label: ACTION_LABELS[value] }))
/** A merge is kept, renamed or dropped, never folded. */
const MERGE_ACTIONS = ACTIONS.filter((a) => a.value !== 'squash' && a.value !== 'fixup')
/** Keys that set the action of the focused row. */
const ACTION_KEYS: Record<string, RewriteAction> = { p: 'pick', r: 'reword', s: 'squash', f: 'fixup', d: 'drop' }
const PREVIEW_DELAY = 350

type Loaded = { model: Model; original: string[]; commits: Commit[] }

export function RebasePanel({
  shared,
  from,
  list,
  close,
}: {
  shared: Shared
  from: string
  /** Commits the history already has, to find `from` without a read. */
  list?: Commit[]
  close: () => void
}) {
  const morph = useMorph()
  const t = useTx()
  const primary = useTxPrimary()
  const reduced = useReducedMotion()
  const latest = useRef({ shared, list })
  latest.current = { shared, list }
  const [loaded, setLoaded] = useState<Loaded>()
  const [model, setModel] = useState<Model>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [texts, setTexts] = useState<Record<string, string>>({})
  const asked = useRef(new Set<string>())
  const [preview, setPreview] = useState<{ key: string; data?: RewritePreview; error?: string }>()
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState<{ before: string }>()
  const [announce, setAnnounce] = useState('')
  const [advising, advise] = useState(false)
  const rows = useRef<HTMLOListElement>(null)
  const refocus = useRef<{ hash: string; on: 'row' | 'handle' }>(undefined)

  // Load the range from the parent of `from` up to HEAD.
  /** What the plan in hand was read for. A page that was out of sight runs its effects again: the plan stays. */
  const readFor = useRef('')
  useEffect(() => {
    // A head that moved meanwhile makes the plan stale. After a run it has moved by design: the result stays.
    const wanted = [from, attempt, latest.current.shared.status.head].join(':')
    if (readFor.current === wanted || (done && loaded)) return
    let active = true
    setLoaded(undefined)
    setError('')
    asked.current.clear()
    void (async () => {
      const { shared, list } = latest.current
      const start = list?.find((c) => c.hash === from) ?? (await window.nova.run(shared.id, { op: 'commitInfo', rev: from }))
      const base = start.parents[0]
      if (!base) throw new Error('根提交没有上一个提交，不能作为起点')
      const commits = await loadRange(shared, base)
      let m = fromCommits(base, shared.status.head!, commits)
      const preset = takePreset(from)
      if (preset) m = squashTogether(m, preset)
      if (active) {
        readFor.current = wanted
        setLoaded({ model: m, original: commits.map((c) => c.hash), commits })
        setModel(m)
      }
    })().catch((e) => active && setError(errorText(e)))
    return () => {
      active = false
    }
  }, [from, attempt])

  // Why this range cannot be rewritten at all (only a hint: the main process checks again).
  const blocked = useMemo(() => {
    if (!loaded) return ''
    const { status } = shared
    if (status.detached || !status.branch) return '分离 HEAD 时不能整理提交'
    if (status.operation) return '有未完成的操作，请先完成或中止'
    return ''
  }, [loaded, shared])

  // The messages of rewords and squashes are read once each.
  useEffect(() => {
    if (!model) return
    const need = new Set<string>()
    model.steps.forEach((s, i) => {
      if (takesMessage(model, i)) {
        need.add(s.hash)
        squashedInto(model, i).forEach((h) => need.add(h))
      }
    })
    for (const hash of need) {
      if (asked.current.has(hash)) continue
      asked.current.add(hash)
      window.nova.run(shared.id, { op: 'detail', hash }).then(
        (d) => setTexts((prev) => ({ ...prev, [hash]: d.message.trimEnd() })),
        () => asked.current.delete(hash),
      )
    }
  }, [model, shared.id])

  const effective = useMemo(() => (model ? withDefaults(model, texts) : undefined), [model, texts])
  const problems = useMemo(() => (effective ? validate(effective) : []), [effective])
  const changed = !!effective && !!loaded && !isUnchanged(effective, loaded.original)
  const plan = useMemo(() => (effective && !problems.length ? toPlan(effective) : undefined), [effective, problems])
  const root = useRef<HTMLElement>(null)
  useUnsaved(shared.id, changed && !done, root)
  const planKey = plan && changed ? JSON.stringify(plan) : ''

  // Live preview: asked a moment after the last edit; an answer that is not for the current plan is dropped.
  useEffect(() => {
    if (!plan || !planKey) return
    let active = true
    const timer = setTimeout(() => {
      window.nova.run(shared.id, { op: 'rewritePreview', plan }).then(
        (data) => active && setPreview({ key: planKey, data }),
        (e) => active && setPreview({ key: planKey, error: errorText(e) }),
      )
    }, PREVIEW_DELAY)
    return () => {
      active = false
      clearTimeout(timer)
    }
    // `plan` is read through `planKey`.
  }, [shared.id, planKey])
  const shownPreview = planKey && preview?.key === planKey ? preview : undefined

  const edit = useCallback((next: (m: Model) => Model) => setModel((m) => (m ? next(m) : m)), [])
  const move = useCallback(
    (index: number, to: number, on: 'row' | 'handle') => {
      if (!model || to < 0 || to >= model.steps.length || to === index) return
      refocus.current = { hash: model.steps[index]!.hash, on }
      setAnnounce(t('已移到第 {n} 位', { n: to + 1 }))
      edit((m) => moveStep(m, index, to))
    },
    [model, edit, t],
  )
  const reorder = useRowReorder(model?.steps.length ?? 0, reduced, (a, b) => move(a, b, 'handle'))
  // A moved row keeps its focus: the browser drops it when the element is re-inserted.
  useLayoutEffect(() => {
    const target = refocus.current
    if (!target) return
    refocus.current = undefined
    const el = rows.current?.querySelector<HTMLElement>(`[data-hash="${target.hash}"]`)
    ;(target.on === 'handle' ? el?.querySelector<HTMLElement>('.hx-rb-handle') : el)?.focus()
  })
  useFlipList(rows, reorder.order.map((i) => model?.steps[i]?.hash ?? ''))

  const conflictsOf = (i: number) =>
    shownPreview?.data?.prediction.conflicts.filter((c) => c.step === i).map((c) => c.path) ?? []

  async function run() {
    if (!plan || !changed || blocked || running) return
    setRunning(true)
    const before = shared.status.head ?? ''
    const result = await withExits(effective ? exitsOf(effective) : [], () => shared.write({ op: 'rewrite', plan }))
    setRunning(false)
    // Stopped at a conflict: there is no "after" to show, and the rebase is finished in the workspace.
    if (result?.startsWith(REWRITE_STOPPED)) {
      // Not when another panel has taken this one's place meanwhile.
      if (root.current) close()
    } else if (result !== null) setDone({ before })
  }

  const onRowKey = (e: KeyboardEvent<HTMLElement>, i: number, hash: string) => {
    if (e.target !== e.currentTarget || !model) return
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      move(i, i + (e.key === 'ArrowUp' ? -1 : 1), 'row')
    } else if (!e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const d = reorder.order.indexOf(i) + (e.key === 'ArrowUp' ? -1 : 1)
      rows.current?.querySelectorAll<HTMLElement>('[data-testid="rebase-row"]')[d]?.focus()
    } else if (!e.altKey && !e.ctrlKey && !e.metaKey && ACTION_KEYS[e.key.toLowerCase()]) {
      e.preventDefault()
      edit((m) => setAction(m, i, ACTION_KEYS[e.key.toLowerCase()]!))
      refocus.current = { hash, on: 'row' }
    }
  }
  const onRootKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && e.ctrlKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void run()
    } else if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input, textarea, .select-list, dialog')) {
      e.stopPropagation()
      close()
    }
  }

  // After it ran, the head moved: show how each commit changed.
  if (done && loaded) {
    const head = shared.status.head
    if (shared.status.operation)
      return (
        <section ref={root} className="hx-rb" data-testid="rebase-panel" aria-label={t('交互式变基')}>
          <EmptyState
            icon={<IconWarn aria-hidden="true" />}
            title={<T>整理停在了冲突处</T>}
            text={<T>请在工作区解决冲突后继续，或中止这次整理。</T>}
            action={
              <button className="secondary" onClick={close}>
                <T>关闭</T>
              </button>
            }
          />
        </section>
      )
    if (head && head !== done.before)
      return <RangeDiff shared={shared} base={loaded.model.base} before={done.before} after={head} close={close} />
    return (
      <section ref={root} className="hx-rb" data-testid="rebase-panel" aria-label={t('交互式变基')}>
        <SkeletonRows rows={3} height={32} />
      </section>
    )
  }

  const tooMany = loaded && !loaded.commits.length
  return (
    <section ref={root} className="hx-rb" data-testid="rebase-panel" aria-label={t('交互式变基')} onKeyDown={onRootKey}>
      <header className="hx-panel-head">
        <strong>
          <T>交互式变基</T>
        </strong>
        {loaded && (
          <small>
            <T vars={{ count: loaded.commits.length }}>{'{count} 个提交，最早的在最上面'}</T>
          </small>
        )}
        {loaded && !blocked && loaded.commits.length > 1 && (
          <button
            className="hx-icon"
            aria-label={t('AI 建议整理')}
            aria-pressed={advising}
            disabled={loaded.commits.length > ARRANGE_LIMIT}
            {...tip(
              loaded.commits.length > ARRANGE_LIMIT
                ? t('提交太多，AI 一次最多整理 {count} 个', { count: ARRANGE_LIMIT })
                : t('AI 建议整理'),
            )}
            onClick={single(() => advise(!advising))}
          >
            <IconSparkle aria-hidden="true" />
          </button>
        )}
        <button className="hx-icon" onClick={close} aria-label={t('关闭')} {...tip(t('关闭'))}>
          <IconClose aria-hidden="true" />
        </button>
      </header>
      {error ? (
        <EmptyState
          error
          title={<T>无法读取要整理的提交</T>}
          text={<T vars={{ error }}>{'{error}'}</T>}
          action={
            <button className="secondary" onClick={() => retry((n) => n + 1)}>
              <T>重试</T>
            </button>
          }
        />
      ) : !loaded || !model || !effective ? (
        <SkeletonRows rows={6} height={34} />
      ) : tooMany ? (
        <EmptyState title={<T>没有可整理的提交</T>} />
      ) : (
        <>
          {blocked && (
            <p ref={morph} className="hx-rb-blocked" role="alert">
              <IconWarn aria-hidden="true" />
              <T>{blocked}</T>
            </p>
          )}
          {advising && !blocked && (
            <AiPanel
              key={model.head}
              title="AI 整理建议"
              request={(job) => ({ op: 'arrange', repo: shared.id, hashes: loaded.original, job })}
              close={() => advise(false)}
              live={liveJson}
              result={(reply) => (
                <>
                  {reply.reason && <div className="ai-text selectable">{reply.reason}</div>}
                  {reply.plan?.length ? (
                    <>
                      <ol className="ai-plan selectable">
                        {reply.plan.map((p) => (
                          <li key={p.hash}>
                            <code>{short(p.hash)}</code>
                            <span>
                              <T>{ACTION_LABELS[p.action]}</T>
                            </span>
                            <strong>{p.message ? subjectOf(p.message) : model.steps.find((s) => s.hash === p.hash)?.subject}</strong>
                          </li>
                        ))}
                      </ol>
                      <div className="ai-actions">
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            setModel(applyPlan(loaded.model, reply.plan!))
                            advise(false)
                          }}
                        >
                          <T>采用</T>
                        </button>
                      </div>
                    </>
                  ) : (
                    <small>
                      <T>不需要整理</T>
                    </small>
                  )}
                </>
              )}
            />
          )}
          <div className="hx-rb-preview" aria-live="polite">
            <PreviewBox
              shared={shared}
              changed={changed}
              problem={problems[0]?.reason}
              state={shownPreview}
              pending={!!planKey && !shownPreview}
            />
          </div>
          <ol className="hx-rb-rows" ref={rows} aria-label={t('要整理的提交')}>
            {reorder.order.map((i, d) => {
              const step = effective.steps[i]!
              const own = problems.find((p) => p.index === i)
              const fold = foldTarget(effective, i) >= 0
              const files = conflictsOf(i)
              const hasText = step.action === 'reword' || takesMessage(effective, i)
              return (
                <li
                  key={step.hash}
                  className="hx-rb-row"
                  data-testid="rebase-row"
                  data-hash={step.hash}
                  data-flip-key={step.hash}
                  data-action={step.action}
                  data-fold={fold || undefined}
                  data-dragging={reorder.from === i || undefined}
                  data-line={reorder.slot === d ? 'before' : reorder.slot === d + 1 && d === effective.steps.length - 1 ? 'after' : undefined}
                  data-conflict={files.length || undefined}
                  tabIndex={d === 0 ? 0 : -1}
                  onKeyDown={(e) => onRowKey(e, i, step.hash)}
                  {...reorder.row(d)}
                >
                  <div className="hx-rb-line">
                    <button
                      className="hx-rb-handle"
                      aria-label={t('{subject}：拖动，或按 Alt+↑ / Alt+↓ 调整顺序', { subject: step.subject })}
                      {...tip(t('拖动调整顺序（Alt+↑ / Alt+↓）'))}
                      onKeyDown={(e) => {
                        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                          e.preventDefault()
                          e.stopPropagation()
                          move(i, i + (e.key === 'ArrowUp' ? -1 : 1), 'handle')
                        }
                      }}
                      {...reorder.handle(i)}
                    >
                      <IconGrip aria-hidden="true" />
                    </button>
                    <Select
                      className="hx-rb-action"
                      testId="rebase-action"
                      label={t('{subject} 的动作', { subject: step.subject })}
                      value={step.action}
                      disabled={!!blocked}
                      options={isMerge(step) ? MERGE_ACTIONS : ACTIONS}
                      onChange={(action) => edit((m) => setAction(m, i, action))}
                    />
                    <code className="hx-rb-hash">{short(step.hash)}</code>
                    {isMerge(step) && (
                      <span className="hx-rb-merge">
                        <T>合并</T>
                      </span>
                    )}
                    <span className="hx-rb-subject" {...tip(step.subject)}>
                      {step.subject}
                    </span>
                    {!!files.length && (
                      <span
                        className="hx-rb-conflict"
                        role="img"
                        aria-label={t('会冲突的文件：{files}', { files: files.join('、') })}
                        {...tip(t('会冲突的文件：{files}', { files: files.join('、') }))}
                      >
                        <IconWarn aria-hidden="true" />
                        <T vars={{ count: files.length }}>{'冲突 {count}'}</T>
                      </span>
                    )}
                    <span className="hx-rb-nudge">
                      <button
                        aria-label={t('上移 {subject}', { subject: step.subject })}
                        disabled={d === 0 || misplaced(moveStep(effective, i, i - 1).steps) >= 0}
                        onClick={() => move(i, i - 1, 'handle')}
                      >
                        <IconChevronUp aria-hidden="true" />
                      </button>
                      <button
                        aria-label={t('下移 {subject}', { subject: step.subject })}
                        disabled={d === effective.steps.length - 1 || misplaced(moveStep(effective, i, i + 1).steps) >= 0}
                        onClick={() => move(i, i + 1, 'handle')}
                      >
                        <IconChevronDown aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                  {hasText && (
                    <textarea
                      className="hx-rb-message"
                      rows={3}
                      aria-label={t(step.action === 'reword' ? '{subject} 的新说明' : '{subject} 合并后的说明', { subject: step.subject })}
                      aria-invalid={!!own || undefined}
                      value={step.message ?? ''}
                      placeholder={primary('读取说明中…')}
                      onChange={(e) => edit((m) => setMessage(m, i, e.target.value))}
                    />
                  )}
                  {own && (
                    <small ref={morph} className="hx-rb-error" role="alert">
                      <T>{own.reason}</T>
                    </small>
                  )}
                </li>
              )
            })}
          </ol>
          <span className="sr-only" role="status">
            {announce}
          </span>
          <footer className="hx-rb-foot">
            <small className="hx-rb-keys">
              <T>↑/↓ 切换行 · Alt+↑/↓ 移动 · P R S F D 设置动作 · Ctrl+Enter 执行 · Esc 关闭</T>
            </small>
            <button
              className="primary"
              data-testid="rebase-run"
              disabled={!changed || !!problems.length || !!blocked || running}
              onClick={() => void run()}
            >
              {running ? <span className="spinner" aria-hidden="true" /> : <IconPlay aria-hidden="true" />}
              <T>执行整理</T>
            </button>
          </footer>
        </>
      )}
    </section>
  )
}

function PreviewBox({
  shared,
  changed,
  problem,
  state,
  pending,
}: {
  shared: Shared
  changed: boolean
  problem?: string
  state?: { data?: RewritePreview; error?: string }
  pending: boolean
}) {
  const t = useTx()
  if (problem)
    return (
      <p className="hx-rb-hint">
        <T>{problem}</T>
      </p>
    )
  if (!changed)
    return (
      <p className="hx-rb-hint">
        <T>改一下动作或顺序，这里会预览整理后的历史和会冲突的文件。</T>
      </p>
    )
  if (state?.error)
    return (
      <p className="hx-rb-hint">
        <T vars={{ error: state.error }}>{'暂时不能预览：{error}'}</T>
      </p>
    )
  if (!state?.data || pending)
    return (
      <p className="hx-rb-hint" role="status">
        <span className="spinner" aria-hidden="true" />
        <T>正在预览…</T>
      </p>
    )
  const p = state.data
  // The new history, newest first like the list.
  const commits = [...p.commits].reverse()
  return (
    <div className="hx-rb-new">
      <p className="hx-rb-hint">
        {p.path === 'memory' ? (
          <T>在对象库中完成，不会停在冲突处。</T>
        ) : (
          <T>需要通过变基执行，遇到冲突会停下等你处理。</T>
        )}{' '}
        {p.sameTree && <T>最终文件内容不变，工作区不受影响。</T>}
      </p>
      <ol className="hx-rb-new-list" aria-label={t('整理后的历史')}>
        {commits.map((c, i) => (
          <li key={i} data-action={c.action}>
            <span>{c.subject}</span>
            {c.from.length > 1 && (
              <small>
                <T vars={{ count: c.from.length }}>{'合并 {count} 个'}</T>
              </small>
            )}
          </li>
        ))}
      </ol>
      <Prediction shared={shared} result={p.prediction} />
    </div>
  )
}
