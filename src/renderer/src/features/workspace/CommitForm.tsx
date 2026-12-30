import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Glyph, IconAlert, IconChevronDown, IconClose, IconHistory, IconMore, IconPencil, IconPlus, IconSparkle, IconTag } from '@/icons'
import { createPortal, flushSync } from 'react-dom'
import type { Status } from '@shared/ipc'
import { T, useLangPrefs, useTx, useTxPrimary } from '@/lib/i18n'
import { localize, type Vars } from '@shared/i18n'
import { Glass } from '@/ui/Glass'
import { readStored, usePersisted, writeStored } from '@/lib/persist'
import { isStaged } from '@/lib/format'
import { keyLabel } from '@/lib/shortcuts'
import { single } from '@/lib/press'
import { expectAbove } from '@/motion/list'
import { useMorph, useMorphLayout } from '@/motion/morph'
import { duration } from '@/motion/timing'
import type { Form } from '@/ui/Dialog'
import { AiPreview, type Previewed } from '@/git/AiPreview'
import { grouped, Menu, menuFrom, type Option, type Popup } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import type { Write } from '@/git/context'
import { errorText } from '@/git/session'
import { addCoAuthor, applyType, type Person, suggestTypes } from '@/git/commitMessage'
import { AiPanel } from '@/git/AiPanel'
import { CommitAssist } from './CommitAssist'
import { AiDraft, type AcceptedDraft } from './AiDraft'
import { useCommitDraft } from './useCommitDraft'
import { MANY } from './ChangeGroup'
import { MessageGrip } from './MessageGrip'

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
  const lang = useLangPrefs()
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
  /** The draft could not be kept on this computer: said once, and gone again when a save works. */
  const [draftLost, setDraftLost] = useState(false)
  const [preview, setPreview] = useState<Previewed>()
  const messageRef = useRef<HTMLTextAreaElement>(null)
  /** Set by hand with the grip; 0 grows with the text. */
  const [fieldHeight, setFieldHeight] = usePersisted('ws-message-height', 0)
  const nameRef = useRef<HTMLInputElement>(null)
  const count = status.changes.filter(isStaged).length
  const conflict = conflicts > 0
  /** Nothing is staged: committing stages all of these first, and says so. */
  const everything = !amend && !count && !conflict && status.changes.length <= MANY ? status.changes : []
  const pushed = !!status.upstream && status.ahead === 0
  const hasCommit = !!status.head && status.head !== '(initial)'
  const message = normal(text)
  const disabled = busy || conflict || !status.identity || !summary.trim() || (!amend && !count && !everything.length) || (amend && !hasCommit)
  const length = [...summary.trim()].length
  const remote = status.upstream?.split('/')[0] || status.remotes[0]?.name
  const clean = !!cleanPanel
  const hasDraft = !!text
  useEffect(() => {
    if (!clean) setDrafting(undefined)
  }, [clean])
  // The draft survives switching repositories and restarting; it is not written while an amend text is being edited.
  useEffect(() => {
    if (!amend) setDraftLost(!writeStored(draftKey, { summary, body }))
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
    commitDraft.clear()
    setAccepted(undefined)
    setReview(undefined)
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
  const footRef = useRef<HTMLDivElement>(null)
  const commitDraft = useCommitDraft()
  const typed = useRef(text)
  typed.current = text
  const [accepted, setAccepted] = useState<AcceptedDraft>()
  const appliedJob = useRef('')
  /** What the draft being shown was written from: the staged files, where HEAD was, and whether it amends. */
  const basis = useRef('')
  const writtenFrom = [amend, status.head, ...status.changes.filter(isStaged).map((c) => JSON.stringify(c))].join('\n')
  useEffect(() => {
    const run = commitDraft.state
    if (run.status !== 'review' || run.initialText || typed.current || appliedJob.current === run.job) return
    const adopted = normal(run.text)
    appliedJob.current = run.job
    setText(adopted)
    setAccepted({ job: run.job, previous: '', text: adopted })
  }, [commitDraft.state])
  /** The changes a review was asked about, and which request it is. */
  const [review, setReview] = useState<{ of: string; n: number }>()
  const [reviewing, setReviewing] = useState(false)
  const writing = commitDraft.running
  // The sparkle button stretches into the stop capsule and back, from the size it had.
  useMorphLayout(footRef, '.ws-ai-generate', String(writing))
  const generate = () => {
    if (writing) {
      commitDraft.stop()
      return
    }
    setAccepted(undefined)
    basis.current = writtenFrom
    void commitDraft.start({ repo: id, amend, lint: !!commitLint, text, host: footRef.current, needsSetup: setUpAi })
  }
  const adoptDraft = () => {
    if (commitDraft.state.status !== 'review') return
    const adopted = normal(commitDraft.state.text)
    setAccepted({ job: commitDraft.state.job, previous: text, text: adopted })
    setText(adopted)
    // The button that was pressed goes away: the hand goes on in the message.
    messageRef.current?.focus()
  }
  const ignoreDraft = () => {
    setAccepted(undefined)
    commitDraft.clear()
    messageRef.current?.focus()
  }
  const undoDraft = () => {
    if (!accepted || text !== accepted.text) return
    setText(accepted.previous)
    setAccepted(undefined)
    commitDraft.clear()
    messageRef.current?.focus()
  }
  const regenerate = () => {
    setAccepted(undefined)
    commitDraft.clear()
    basis.current = writtenFrom
    void commitDraft.start({ repo: id, amend, lint: !!commitLint, text, host: footRef.current, needsSetup: setUpAi })
  }
  async function previewSent() {
    try {
      const reply = await window.nova.ai({ op: 'commit', repo: id, amend, lint: !!commitLint, job: crypto.randomUUID(), dry: true })
      if (reply.needsSetup) {
        setUpAi()
        return
      }
      setPreview(reply.preview ? { result: reply.preview } : { error: '模型没有给出内容' })
    } catch (cause) {
      setPreview({ error: errorText(cause) })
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
    const at = menuFrom(e, [], t('提交选项'))
    const recent = readStored<string[]>('recent-messages', [])
    const types = typeChoices().map((name): Option => [name, () => setSummary(applyType(summary, name))])
    const items: Option[] = [['提交类型', types, undefined, { icon: IconTag }]]
    if (recent.length) items.push(['最近的提交信息', recent.map((m): Option => [m, () => setSummary(m)]), undefined, { icon: IconHistory }])
    items.push(['添加协作者…', () => void pickAuthor(at), undefined, { icon: IconPlus }])
    items.push(['查看将发送的内容…', () => void previewSent(), undefined, { icon: IconSparkle }])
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
  /** The hint of the commit button: its name in both languages, and what is about to be staged. */
  const commitHint = () => {
    const say = (template: string, vars?: Vars) => localize(template, lang, vars)
    const title = say(amend ? '修改提交' : '提交')
    const files = everything.slice(0, 12).map((c) => ({ code: c.y, path: c.path }))
    const rest = everything.length - files.length
    const more = rest ? say('另有 {count} 个文件', { count: rest }) : undefined
    return tip(title.primary, {
      shortcut: keyLabel('commit'),
      detail: { sub: title.secondary, files, more: more && { text: more.primary, sub: more.secondary } },
    })
  }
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
        {hasCommit && !hasDraft && (
          <button type="button" disabled={busy} onClick={() => start(true)}>
            <T>修改上次提交</T>
          </button>
        )}
      </div>,
    )
  }
  // Checked as the identity is typed, the way a dialog's fields are: a bad one says so beside it.
  const nameBad = /[<>]/.test(who.name)
  const mailBad = !!who.email.trim() && !/^\S+@\S+$/.test(who.email.trim())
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
      <MessageGrip field={messageRef} height={fieldHeight} setHeight={setFieldHeight} />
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
            aria-invalid={nameBad || undefined}
            aria-describedby={nameBad ? 'identity-name-error' : undefined}
            onChange={(e) => setWho({ ...who, name: e.target.value })}
          />
          {nameBad && (
            <span id="identity-name-error" className="field-error" role="alert">
              <IconAlert aria-hidden="true" />
              <T>姓名含有无效字符</T>
            </span>
          )}
          <input
            aria-label={t('邮箱')}
            type="email"
            placeholder={tp('邮箱')}
            value={who.email}
            maxLength={200}
            aria-invalid={mailBad || undefined}
            aria-describedby={mailBad ? 'identity-email-error' : undefined}
            onChange={(e) => setWho({ ...who, email: e.target.value })}
          />
          {mailBad && (
            <span id="identity-email-error" className="field-error" role="alert">
              <IconAlert aria-hidden="true" />
              <T>例如 name@example.com</T>
            </span>
          )}
          <button
            type="button"
            className="secondary"
            disabled={busy || nameBad || !who.name.trim() || mailBad || !/^\S+@\S+$/.test(who.email.trim())}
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
          data-sized={fieldHeight ? true : undefined}
          style={fieldHeight ? { height: fieldHeight } : undefined}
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
      {draftLost && (
        <span className="field-error" role="alert">
          <IconAlert aria-hidden="true" />
          <T>草稿没能保存到本地，关闭后可能丢失</T>
        </span>
      )}
      <CommitAssist status={status} message={message} amend={amend} pushed={pushed} lint={!!commitLint} />
      {/* What comes back from a model can be long: it scrolls here, the message and the buttons stay. */}
      <div className="ws-form-answers">
        <AiDraft
          draft={commitDraft.state}
          currentText={text}
          accepted={accepted}
          onAdopt={adoptDraft}
          onIgnore={ignoreDraft}
          onUndo={undoDraft}
          stale={basis.current !== writtenFrom}
          onCopy={async () => {
            if (!navigator.clipboard || commitDraft.state.status === 'idle') return false
            return navigator.clipboard.writeText(commitDraft.state.text).then(
              () => true,
              () => false,
            )
          }}
          onRegenerate={regenerate}
        />
        {review && (
          <>
            <AiPanel
              key={review.n}
              title="AI 审查改动"
              request={(job) => ({ op: 'review', repo: id, amend, job })}
              close={() => setReview(undefined)}
              working={setReviewing}
            />
            {review.of !== writtenFrom && (
              <small className="ws-ai-error">
                <T>暂存的内容在审查后变了，请重新审查</T>
              </small>
            )}
          </>
        )}
      </div>
      <div ref={footRef} className="ws-row ws-form-foot">
        {(hasCommit || amend) && (
          <label
            className="ws-check"
            {...tip(
              pushed
                ? t('最新提交已推送到上游，修改后需要强制推送')
                : t('用当前暂存内容和新信息替换最近一次提交'),
            )}
          >
            <input
              type="checkbox"
              checked={amend}
              disabled={busy}
              onChange={(e) => void toggleAmend(e.target.checked)}
            />
            <T>修改上次提交</T>
          </label>
        )}
        <button
          type="button"
          className="secondary ws-tool ws-ai-tool ws-ai-generate"
          aria-label={writing ? t('停止生成') : t('生成说明')}
          {...tip(writing ? t('停止生成') : count || amend || everything.length ? t('生成说明') : why ? t(why) : t('生成说明'))}
          disabled={!writing && (busy || pending || (!count && !amend && !everything.length))}
          onClick={single(generate)}
        >
          {writing ? (
            <>
              <span className="spinner" aria-hidden="true" />
              <span>
                <T>停止</T>
              </span>
              <span className="ws-ai-seconds">{Math.floor(commitDraft.state.status === 'idle' ? 0 : commitDraft.state.elapsedSeconds)}s</span>
            </>
          ) : (
            <>
              <IconSparkle />
              <span>
                <T>生成</T>
              </span>
            </>
          )}
        </button>
        <button
          type="button"
          className="secondary ws-tool ws-ai-tool"
          {...tip(t('AI 审查将提交的改动'))}
          aria-label={t('AI 审查将提交的改动')}
          data-ai-busy={reviewing || undefined}
          disabled={busy || pending || (!count && !amend && !everything.length)}
          onClick={single(() => {
            // A review of these changes is already under way; its panel is where it is stopped.
            if (reviewing && review?.of === writtenFrom) return
            setReview((now) => ({ of: writtenFrom, n: (now?.n ?? 0) + 1 }))
          })}
        >
          <IconSparkle />
          <span>
            <T>审查</T>
          </span>
        </button>
        <button type="button" className="secondary ws-tool ws-form-more" aria-haspopup="menu" {...tip(t('更多提交选项'))} aria-label={t('更多提交选项')} onClick={options}>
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
                {...commitHint()}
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
      {preview && <AiPreview shown={preview} close={() => setPreview(undefined)} />}
    </>
  )
}
