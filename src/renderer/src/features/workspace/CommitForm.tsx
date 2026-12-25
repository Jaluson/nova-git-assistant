import { useEffect, useRef, useState } from 'react'
import { Glyph, IconChevronDown, IconHistory } from '@/icons'
import { createPortal } from 'react-dom'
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
import { grouped, Menu, menuAt, type Option, type Popup } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import type { Write } from '@/git/context'
import { addCoAuthor, applyType, parseConventional, type Person, suggestTypes } from '@/git/commitMessage'
import { CommitAssist } from './CommitAssist'
import { MANY } from './ChangeGroup'

const commitHash = (output: string) => /^\[[^\]]*? ([0-9a-f]{7,})\]/m.exec(output)?.[1]
const types = ['feat', 'fix', 'docs', 'refactor', 'perf', 'test', 'chore']

export function CommitForm({
  id,
  status,
  busy,
  write,
  conflicts,
  toConflict,
  committed,
  commitLint,
  prompt,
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
  prompt: (f: Form) => void
}) {
  const t = useTx()
  const morph = useMorph()
  const tp = useTxPrimary()
  const draftKey = 'draft:' + id
  const [summary, setSummary] = useState(() => readStored(draftKey, { summary: '', body: '' }).summary ?? '')
  const [body, setBody] = useState(() => readStored(draftKey, { summary: '', body: '' }).body ?? '')
  const [amend, setAmend] = useState(false)
  const [prefill, setPrefill] = useState<string>()
  const [done, setDone] = useState(false)
  // A commit in flight shows a spinner.
  const [pending, setPending] = useState(false)
  const sending = useRef(false)
  const [menu, showMenu] = useState<Popup>()
  const [who, setWho] = useState({ name: '', email: '' })
  const summaryRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const count = status.changes.filter(isStaged).length
  const conflict = conflicts > 0
  /** Nothing is staged: committing stages all of these first, and says so. */
  const everything = !amend && !count && !conflict && status.changes.length <= MANY ? status.changes : []
  const pushed = !!status.upstream && status.ahead === 0
  const canAmend = !!status.head && !pushed
  const message = summary.trim() + (body.trim() ? '\n\n' + body.trim() : '')
  const disabled = busy || conflict || !status.identity || !summary.trim() || (!amend && !count && !everything.length) || (amend && !canAmend)
  const length = [...summary.trim()].length
  const remote = status.upstream?.split('/')[0] || status.remotes[0]?.name
  // The draft survives switching repositories and restarting; it is not written while an amend text is being edited.
  useEffect(() => {
    if (!amend) writeStored(draftKey, { summary, body })
  }, [draftKey, summary, body, amend])
  async function toggleAmend(next: boolean) {
    setAmend(next)
    if (!next) {
      if (prefill !== undefined && message === prefill) {
        setSummary('')
        setBody('')
      }
      setPrefill(undefined)
      return
    }
    if (summary.trim() || body.trim() || !status.head) return
    try {
      const detail = await window.nova.run(id, { op: 'detail', hash: status.head })
      const [first, ...rest] = detail.message.split('\n')
      setSummary((s) => s || first)
      setBody((b) => b || rest.join('\n').trim())
      setPrefill(detail.message.trim())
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
    if (status.head) expectAbove(id, status.head)
    committed(commitHash(output), subject, amend)
    writeStored('recent-messages', [subject, ...readStored<string[]>('recent-messages', []).filter((m) => m !== subject)].slice(0, 8))
    setSummary((s) => (s.trim() + (body.trim() ? '\n\n' + body.trim() : '') === sent ? '' : s))
    setBody('')
    setAmend(false)
    setPrefill(undefined)
    writeStored(draftKey, { summary: '', body: '' })
    setDone(true)
    setTimeout(() => setDone(false), duration(1400))
    if (push && remote) await write({ op: 'push', remote })
  }
  const latest = useRef(message)
  latest.current = message
  const addAuthor = (person: Person) => {
    const [first = '', ...rest] = addCoAuthor(latest.current, person).split('\n')
    setSummary(first)
    setBody(rest.join('\n').replace(/^\n+/, ''))
  }
  /** Recent authors in a menu, which opens at once and fills in when they are read; anyone else by name and email. */
  async function pickAuthor(e: React.MouseEvent) {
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
    const first = menuAt(e, grouped([['读取中…', () => {}, 'muted']], [other]))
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
    if (document.querySelector('.popup[data-leaving]')) return
    showMenu((now) => (now === first ? { ...first, items: grouped(people, [other]) } : now))
  }
  const keys = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }
  const recent = readStored<string[]>('recent-messages', [])
  const type = parseConventional(summary).type
  // The types the staged files suggest come first.
  const typeChoices = () => [...new Set([...(commitLint ? suggestTypes(status.changes.filter(isStaged).map((c) => c.path)) : []), ...types])]
  /** What still has to happen before the commit, or what an amend without staged files does. */
  const why = !status.identity
    ? '请先设置提交者'
    : !count && !everything.length && !amend
      ? status.changes.length
        ? '改动太多，请先暂存要提交的文件'
        : '没有可提交的更改'
      : !summary.trim()
        ? '请先填写提交摘要'
        : amend && !count
          ? '仅修改提交信息'
          : ''
  /** Where to do what `why` asks for. */
  const lead = !status.identity ? nameRef : why && !summary.trim() && (count || everything.length || amend) ? summaryRef : undefined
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
  return (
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
      <div className="field-box ws-summary-field">
        <input
          ref={summaryRef}
          value={summary}
          aria-label={t('提交摘要')}
          placeholder={amend ? tp('修改后的提交摘要') : tp('提交摘要（必填）')}
          maxLength={4096}
          onChange={(e) => setSummary(e.target.value)}
          onKeyDown={keys}
        />
        <span
          className="ws-count"
          data-level={length > 72 ? 'over' : length > 50 ? 'warn' : undefined}
          {...tip(t('摘要建议不超过 50 个字符，最多 72 个'))}
        >
          {length}/50
        </span>
        {!!recent.length && (
          <button
            type="button"
            className="ws-tool"
            {...tip(t('最近的提交信息'))}
            aria-label={t('最近的提交信息')}
            onClick={(e) =>
              showMenu(
                menuAt(
                  e,
                  recent.map((m): Option => [m, () => setSummary(m)]),
                ),
              )
            }
          >
            <IconHistory />
          </button>
        )}
      </div>
      <textarea
        value={body}
        aria-label={t('详细描述')}
        placeholder={tp('详细描述（可选）')}
        maxLength={4096}
        rows={2}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={keys}
      />
      <CommitAssist status={status} message={message} amend={amend} lint={!!commitLint} />
      <div className="ws-row ws-form-foot">
        <label
          className="ws-check"
          {...tip(!status.head
              ? t('还没有提交')
              : pushed
                ? t('最新提交已推送到上游，修改它需要强制推送，因此不提供')
                : t('用当前暂存内容和新信息替换最近一次提交'))}
        >
          <input
            type="checkbox"
            checked={amend}
            disabled={!canAmend || busy}
            onChange={(e) => void toggleAmend(e.target.checked)}
          />
          <T>修改上次提交</T>
        </label>
        <button
          type="button"
          className="ws-tool"
          aria-haspopup="menu"
          {...tip(t('提交类型'))}
          onClick={(e) =>
            showMenu(menuAt(e, typeChoices().map((name): Option => [name, () => setSummary(applyType(summary, name))])))
          }
        >
          {type ? <span>{type}</span> : <T>类型</T>}
          <IconChevronDown aria-hidden="true" />
        </button>
        <button type="button" className="ws-tool" aria-haspopup="menu" onClick={(e) => void pickAuthor(e)}>
          <T>添加协作者</T>
        </button>
        <span className="ws-form-go">
          {why &&
            (lead ? (
              <button ref={morph} type="button" className="ws-form-why" onClick={() => lead.current?.focus()}>
                <T>{why}</T>
              </button>
            ) : (
              <small ref={morph} className="ws-form-why">
                <T>{why}</T>
              </small>
            ))}
          <span className="ws-split" data-magnet data-mark="commit">
            <button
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
                onClick={(e) => showMenu(menuAt(e, [['提交并推送', () => void submit(true)]]))}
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
        </span>
      </div>
      {menu && createPortal(<Menu popup={menu} close={() => showMenu(undefined)} />, document.body)}
    </form>
  )
}
