import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Glyph, IconChevronDown, IconClose, IconMore, IconPencil, IconSparkle } from '@/icons'
import { createPortal, flushSync } from 'react-dom'
import type { Status } from '@shared/ipc'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { Glass } from '@/ui/Glass'
import { readStored, writeStored } from '@/lib/persist'
import { isStaged } from '@/lib/format'
import { keyLabel } from '@/lib/shortcuts'
import { expectAbove } from '@/motion/list'
import { useMorph } from '@/motion/morph'
import { duration } from '@/motion/timing'
import type { Form } from '@/ui/Dialog'
import { grouped, Menu, menuFrom, type Option, type Popup } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import type { Write } from '@/git/context'
import { errorText } from '@/git/session'
import { DECLINED } from '@shared/ask'
import { addCoAuthor, applyType, type Person, suggestTypes } from '@/git/commitMessage'
import { CommitAssist } from './CommitAssist'
import { MANY } from './ChangeGroup'

const commitHash = (output: string) => /^\[[^\]]*? ([0-9a-f]{7,})\]/m.exec(output)?.[1]
const types = ['feat', 'fix', 'docs', 'refactor', 'perf', 'test', 'chore']
/** A message as Git reads it: the first line is the summary, what follows it the body. */
const parts = (text: string) => {
  const [summary = '', ...rest] = text.split('\n')
  return { summary, body: rest.join('\n').trim() }
}
/** With the blank line that sets the body apart from the summary. */
const compose = (summary: string, body: string) => (body ? summary + '\n\n' + body : summary)
/** A message as it is committed. */
const normal = (text: string) => compose(parts(text).summary.trim(), parts(text).body)

export function CommitForm({
  id,
  status,
  busy,
  write,
  conflicts,
  toConflict,
  committed,
  commitLint,
  setUpAi,
  prompt,
  cleanPanel,
  hiddenFiles,
  clearFilter,
}: {
  id: string
  status: Status
  /** How many files are in conflict: the form is folded away until they are settled. */
  conflicts: number
  /** Opens the first of them. */
  toConflict: () => void
  committed: (hash: string | undefined, subject: string, amended: boolean) => void
  busy: boolean
  write: Write
  /** Conventional-commit hints (the commitLint preference). */
  commitLint?: boolean
  /** Opens the AI settings. */
  setUpAi: () => void
  prompt: (f: Form) => void
  /** The clean tree replaces the diff. Fold an unused form into its actions. */
  cleanPanel?: (actions: ReactNode) => ReactNode
  /** Files in the commit that the current search leaves out of the list. */
  hiddenFiles: number
  clearFilter: () => void
}) {
  const t = useTx()
  const morph = useMorph()
  const tp = useTxPrimary()
  const draftKey = 'draft:' + id
  const [text, setText] = useState(() => {
    const draft = readStored(draftKey, { summary: '', body: '' })
    return compose(draft.summary ?? '', draft.body ?? '')
  })
  const { summary, body } = parts(text)
  /** Replaces the first line; the rest stays. */
  const setSummary = (line: string) => setText((now) => [line, ...now.split('\n').slice(1)].join('\n'))
  // A saved draft opens on its own unless the user explicitly folded it in this clean tree.
  const [drafting, setDrafting] = useState<boolean>()
  const [amend, setAmend] = useState(false)
  const [prefill, setPrefill] = useState<string>()
  const [done, setDone] = useState(false)
  // A commit in flight shows a spinner.
  const [pending, setPending] = useState(false)
  const sending = useRef(false)
  const [menu, showMenu] = useState<Popup>()
  const [who, setWho] = useState({ name: '', email: '' })
  const messageRef = useRef<HTMLTextAreaElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const count = status.changes.filter(isStaged).length
  const conflict = conflicts > 0
  /** Nothing is staged: committing stages all of these first, and says so. */
  const everything = !amend && !count && !conflict && status.changes.length <= MANY ? status.changes : []
  const pushed = !!status.upstream && status.ahead === 0
  const hasCommit = !!status.head && status.head !== '(initial)'
  const canAmend = hasCommit && !pushed
  const message = normal(text)
  const disabled = busy || conflict || !status.identity || !summary.trim() || (!amend && !count && !everything.length) || (amend && !canAmend)
  const length = [...summary.trim()].length
  const remote = status.upstream?.split('/')[0] || status.remotes[0]?.name
  const clean = !!cleanPanel
  const hasDraft = !!text
  useEffect(() => {
    if (!clean) setDrafting(undefined)
  }, [clean])
  // The draft survives switching repositories and restarting; it is not written while an amend text is being edited.
  useEffect(() => {
    if (!amend) writeStored(draftKey, { summary, body })
  }, [draftKey, summary, body, amend])
  const prefillRequest = useRef(0)
  async function toggleAmend(next: boolean) {
    const request = ++prefillRequest.current
    setAmend(next)
    if (!next) {
      if (prefill !== undefined && message === prefill) {
        setText('')
      }
      setPrefill(undefined)
      return
    }
    if (text.trim() || !status.head) return
    try {
      const detail = await window.nova.run(id, { op: 'detail', hash: status.head })
      if (request !== prefillRequest.current) return
      const last = detail.message.trim()
      setText((now) => now || last)
      setPrefill(normal(last))
    } catch {
      // Prefill is a convenience; the user can still type the message.
    }
  }
  async function submit(push = false) {
    // The ref stops a second submit (Ctrl+Enter, or a double click) while the first one is still running.
    if (disabled || sending.current) return
    const sent = message
    const subject = summary.trim()
    sending.current = true
    setPending(true)
    let output: string | null
    try {
      // What is staged stays staged when the commit then fails, and the message is kept.
      if (everything.length && (await write({ op: 'stage', files: everything.map((c) => c.path) })) === null) return
      output = await write({ op: 'commit', message: sent, amend })
    } finally {
      sending.current = false
      setPending(false)
    }
    if (output === null) return
    stopWriting()
    setWritten(undefined)
    if (status.head) expectAbove(id, status.head)
    committed(commitHash(output), subject, amend)
    writeStored('recent-messages', [subject, ...readStored<string[]>('recent-messages', []).filter((m) => m !== subject)].slice(0, 8))
    setText((now) => (normal(now) === sent ? '' : now))
    setDrafting(undefined)
    prefillRequest.current++
    setAmend(false)
    setPrefill(undefined)
    writeStored(draftKey, { summary: '', body: '' })
    setDone(true)
    setTimeout(() => setDone(false), duration(1400))
    if (push && remote) await write({ op: 'push', remote })
  }
  const latest = useRef(message)
  latest.current = message
  const addAuthor = (person: Person) => setText(addCoAuthor(latest.current, person))
  /** Recent authors in a menu, which opens at once and fills in when they are read; anyone else by name and email. */
  async function pickAuthor(at: Popup) {
    const other: Option = [
      '其他人…',
      () =>
        prompt({
          title: '添加协作者',
          fields: [
            { label: '姓名', validate: (v) => (/[<>]/.test(v) ? '姓名或邮箱含有无效字符' : '') },
            { label: '邮箱', validate: (v) => (/^[^\s<>]+@[^\s<>]+$/.test(v.trim()) ? '' : '例如 name@example.com') },
          ],
          confirm: '添加',
          submit: ([name, email]) => addAuthor({ name, email }),
        }),
    ]
    const first = { ...at, items: grouped([['读取中…', () => {}, 'muted']], [other]) }
    showMenu(first)
    let people: Option[]
    try {
      people = (await window.nova.run(id, { op: 'authors' }))
        .filter((p) => addCoAuthor(latest.current, p) !== latest.current)
        .map((p) => [`${p.name} <${p.email}>`, () => addAuthor(p)])
    } catch {
      people = [['读取最近的作者失败', () => {}, 'muted']]
    }
    // Only this menu is filled in: not one opened since, and not one that is closing, which new items would open again.
    // A submenu on its way out has no role any more, and does not count.
    if (document.querySelector('.popup[role="menu"][data-leaving]')) return
    showMenu((now) => (now === first ? { ...first, items: grouped(people, [other]) } : now))
  }
  /** The message a model is writing, by the name the main process knows it under. */
  const job = useRef('')
  const [writing, setWriting] = useState(false)
  /** What to say about the last answer; `before` is what it replaced. */
  const [written, setWritten] = useState<{ before?: string; truncated?: boolean; error?: string }>()
  const typed = useRef(text)
  typed.current = text
  const stopWriting = () => {
    if (!job.current) return
    void window.nova.ai({ op: 'cancel', job: job.current }).catch(() => undefined)
    job.current = ''
    setWriting(false)
  }
  const stop = useRef(stopWriting)
  stop.current = stopWriting
  useEffect(() => () => stop.current(), [])
  async function generate() {
    if (writing) return stopWriting()
    const name = crypto.randomUUID()
    job.current = name
    setWriting(true)
    setWritten(undefined)
    try {
      const reply = await window.nova.ai({ op: 'commit', repo: id, amend, lint: !!commitLint, job: name })
      // Stopped, or another one asked for since.
      if (job.current !== name) return
      if (reply.needsSetup) setUpAi()
      if (!reply.draft) return
      const before = typed.current
      setText(normal(reply.draft.message))
      setWritten({ before, truncated: reply.draft.truncated })
    } catch (e) {
      const error = errorText(e)
      if (job.current === name && error !== DECLINED) setWritten({ error })
    } finally {
      if (job.current === name) {
        job.current = ''
        setWriting(false)
      }
    }
  }
  const keys = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }
  // The types the staged files suggest come first.
  const typeChoices = () => [...new Set([...(commitLint ? suggestTypes(status.changes.filter(isStaged).map((c) => c.path)) : []), ...types])]
  /** What helps to write the message. The authors open in place of this menu, which is gone by then: its place is kept. */
  const options = (e: React.MouseEvent) => {
    const at = menuFrom(e, [], t('更多提交选项'))
    const recent = readStored<string[]>('recent-messages', [])
    const items: Option[] = [['提交类型', typeChoices().map((name): Option => [name, () => setSummary(applyType(summary, name))])]]
    if (recent.length) items.push(['最近的提交信息', recent.map((m): Option => [m, () => setSummary(m)])])
    items.push(['添加协作者…', () => void pickAuthor(at)])
    showMenu({ ...at, items })
  }
  /** A blank summary already has a placeholder, and the amend preview explains what it includes. */
  const why = !status.identity
    ? '请先设置提交者'
    : !clean && !count && !everything.length && !amend
      ? status.changes.length
        ? '改动太多，请先暂存要提交的文件'
        : '没有可提交的更改'
      : ''
  const names = everything.slice(0, 12).map((c) => (c.y === '?' ? t('{path}（新文件）', { path: c.path }) : c.path))
  if (everything.length > names.length) names.push(t('另有 {count} 个文件', { count: everything.length - names.length }))
  if (conflict)
    return (
      <div className="ws-form ws-form-folded" data-glass="thick">
        <Glass />
        <span>
          <T vars={{ count: conflicts }}>{'还有 {count} 个文件存在冲突，解决后才能提交'}</T>
        </span>
        <button type="button" className="secondary" onClick={toConflict}>
          <T>去解决</T>
        </button>
      </div>
    )
  if (cleanPanel && !(drafting ?? hasDraft) && !amend && !pending) {
    const start = (edit: boolean) => {
      flushSync(() => {
        setDone(false)
        if (edit) void toggleAmend(true)
        else setDrafting(true)
      })
      messageRef.current?.focus()
    }
    return cleanPanel(
      <div className="ws-clean-actions">
        <button type="button" className="secondary" onClick={() => start(false)}>
          <IconPencil aria-hidden="true" />
          <T>{hasDraft ? '继续写草稿' : '写提交草稿'}</T>
        </button>
        {canAmend && !hasDraft && (
          <button type="button" disabled={busy} onClick={() => start(true)}>
            <T>修改上次提交</T>
          </button>
        )}
      </div>,
    )
  }
  const form = (
    <form
      className="ws-form"
      data-glass="thick"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Glass />
      {!status.identity && (
        <div className="ws-identity" role="group" aria-label={t('设置提交者')}>
          <strong>
            <T>先告诉 Git 你是谁</T>
          </strong>
          <small>
            <T>提交需要姓名和邮箱，将写入全局 Git 配置（仅保存在本机）。</T>
          </small>
          <input
            ref={nameRef}
            aria-label={t('姓名')}
            placeholder={tp('姓名')}
            value={who.name}
            maxLength={200}
            onChange={(e) => setWho({ ...who, name: e.target.value })}
          />
          <input
            aria-label={t('邮箱')}
            type="email"
            placeholder={tp('邮箱')}
            value={who.email}
            maxLength={200}
            onChange={(e) => setWho({ ...who, email: e.target.value })}
          />
          <button
            type="button"
            className="secondary"
            disabled={busy || !who.name.trim() || !/^\S+@\S+$/.test(who.email.trim())}
            onClick={() => void write({ op: 'setIdentity', name: who.name.trim(), email: who.email.trim() })}
          >
            <T>保存</T>
          </button>
        </div>
      )}
      {/* The whole message in one field: the first line is the summary, what follows it the body. */}
      <div className="field-box ws-message">
        <textarea
          ref={messageRef}
          value={text}
          aria-label={t('提交信息')}
          placeholder={amend ? tp('修改后的提交信息') : tp('提交信息（第一行为摘要，必填）')}
          maxLength={4095}
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={keys}
        />
        {length > 50 && (
          <span
            ref={morph}
            className="ws-count"
            data-level={length > 72 ? 'over' : 'warn'}
            {...tip(t('摘要建议不超过 50 个字符，最多 72 个'))}
          >
            {length}/50
          </span>
        )}
      </div>
      <CommitAssist status={status} message={message} amend={amend} lint={!!commitLint} />
      {written && (
        <div ref={morph} className="ws-ai-note" data-error={!!written.error || undefined} role="status">
          <span className="selectable">
            <T>{written.error ?? (written.truncated ? '改动较大，说明只根据部分内容生成，请检查' : '说明由 AI 生成，请检查后再提交')}</T>
          </span>
          {written.before !== undefined && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setText(written.before!)
                setWritten(undefined)
              }}
            >
              <T>撤销</T>
            </button>
          )}
        </div>
      )}
      <div className="ws-row ws-form-foot">
        {(hasCommit || amend) && (
          <label
            className="ws-check"
            {...tip(
              pushed
                ? t('最新提交已推送到上游，修改它需要强制推送，因此不提供')
                : t('用当前暂存内容和新信息替换最近一次提交'),
            )}
          >
            <input
              type="checkbox"
              checked={amend}
              disabled={(!canAmend && !amend) || busy}
              onChange={(e) => void toggleAmend(e.target.checked)}
            />
            <T>修改上次提交</T>
          </label>
        )}
        <button
          type="button"
          className="ws-tool"
          aria-label={writing ? t('停止生成') : t('生成说明')}
          {...tip(writing ? t('停止生成') : count || amend || everything.length ? t('生成说明') : why ? t(why) : t('生成说明'))}
          disabled={!writing && (busy || pending || (!count && !amend && !everything.length))}
          onClick={() => void generate()}
        >
          {writing ? <span className="spinner" aria-hidden="true" /> : <IconSparkle />}
        </button>
        <button type="button" className="ws-tool" aria-haspopup="menu" {...tip(t('更多提交选项'))} aria-label={t('更多提交选项')} onClick={options}>
          <IconMore />
        </button>
        {!!hiddenFiles && (count > 0 || everything.length > 0) && (
          <button type="button" className="ws-form-why" {...tip(t('清除筛选'))} onClick={clearFilter}>
            <T vars={{ count: hiddenFiles }}>{'包含筛选外的 {count} 个文件'}</T>
            <IconClose aria-hidden="true" />
          </button>
        )}
        <span className="ws-form-go">
          {why &&
            (!status.identity ? (
              <button ref={morph} type="button" className="ws-form-why" onClick={() => nameRef.current?.focus()}>
                <T>{why}</T>
              </button>
            ) : (
              <small ref={morph} className="ws-form-why">
                <T>{why}</T>
              </small>
            ))}
          {clean && !amend ? (
            <button type="button" onClick={() => setDrafting(false)}>
              <T>收起</T>
            </button>
          ) : (
            <span className="ws-split" data-magnet data-mark="commit">
              <button
                type="submit"
                className="primary"
                data-spot
                data-done={done || undefined}
                aria-busy={pending || undefined}
                disabled={(disabled || pending) && !done}
                {...tip([amend ? t('修改提交 ({keys})', { keys: keyLabel('commit') }) : t('提交 ({keys})', { keys: keyLabel('commit') }), ...names].join('\n'))}
              >
                {pending ? <span className="spinner" aria-hidden="true" /> : <Glyph name={done ? 'check' : 'commit'} className={done ? 'tick' : undefined} />}
                {done ? (
                  <T>已提交</T>
                ) : amend ? (
                  <T>修改提交</T>
                ) : count ? (
                  count === 1 ? <T>提交 1 个文件</T> : <T vars={{ count }}>{'提交 {count} 个文件'}</T>
                ) : everything.length ? (
                  everything.length === 1 ? (
                    <T>全部暂存并提交 1 个文件</T>
                  ) : (
                    <T vars={{ count: everything.length }}>{'全部暂存并提交 {count} 个文件'}</T>
                  )
                ) : (
                  <T>提交</T>
                )}
              </button>
              {!amend && !!remote && (
                <button
                  type="button"
                  className="primary ws-split-more"
                  disabled={disabled}
                  {...tip(t('更多提交方式'))}
                  aria-label={t('更多提交方式')}
                  onClick={(e) => showMenu(menuFrom(e, [['提交并推送', () => void submit(true)]], t('更多提交方式')))}
                >
                  <IconChevronDown />
                </button>
              )}
              {/* Light moving under the surface of a commit that is ready to be made (styles/ambient.css). */}
              <span className="aurora" aria-hidden="true" data-off={disabled || pending || done || undefined}>
                <i />
                <i />
              </span>
            </span>
          )}
        </span>
      </div>
      {menu && createPortal(<Menu popup={menu} close={() => showMenu(undefined)} />, document.body)}
    </form>
  )
  return (
    <>
      {cleanPanel?.(null)}
      {form}
    </>
  )
}
