// Owner: R7. Helpers under the commit form (F29-F31): format hints, co-authors and the amend preview.
import { useMemo, useState } from 'react'
import type { Status } from '../../../shared/ipc'
import { T, useTx, useTxPrimary } from '../i18n'
import { useRead } from '../WorkspaceDiff'
import {
  COMMIT_TYPES,
  addCoAuthor,
  applyType,
  coAuthorsOf,
  distinctAuthors,
  lintMessage,
  parseConventional,
  suggestTypes,
  type LintCode,
} from '../commitMessage'
import '../styles/history-motion.css'

const STAGED = (c: Status['changes'][number]) => !c.conflict && c.x !== '.' && c.x !== '?'

/** What each hint says; the texts are written out so the i18n scan can find them. */
function Hint({ code }: { code: LintCode }) {
  switch (code) {
    case 'missingType':
      return <T>建议以「类型: 说明」开头，例如 feat: 增加搜索</T>
    case 'unknownType':
      return <T>不常见的类型，常用的有 feat、fix、docs、refactor、test、chore</T>
    case 'uppercaseType':
      return <T>类型建议使用小写</T>
    case 'emptyDescription':
      return <T>冒号后还没有说明</T>
    case 'trailingPeriod':
      return <T>摘要末尾不需要句号</T>
    case 'longish':
      return <T>摘要超过 50 个字符，建议精简</T>
    case 'tooLong':
      return <T>摘要超过 72 个字符</T>
  }
}

/** Authors of the last commits, loaded only while the picker is open. */
function AuthorPicker({
  id,
  status,
  message,
  setMessage,
  close,
}: {
  id: string
  status: Status
  message: string
  setMessage: (m: string) => void
  close: () => void
}) {
  const t = useTx()
  const tp = useTxPrimary()
  const [email, setEmail] = useState('')
  const { data, message: note } = useRead(id, status, { op: 'history', skip: 0, query: '' }, 'text')
  const authors = useMemo(() => distinctAuthors((data ?? []).slice(0, 200)), [data])
  const taken = coAuthorsOf(message).map((p) => p.name.toLowerCase())
  return (
    <div className="hx-assist-pick-box" data-testid="coauthor-picker">
      {note}
      <div className="hx-assist-row">
        <input
          type="email"
          aria-label={t('协作者邮箱（可选）')}
          placeholder={tp('协作者邮箱（可选）')}
          value={email}
          maxLength={200}
          onChange={(e) => setEmail(e.target.value)}
        />
        <span className="hx-assist-hint">
          <T>历史中取不到邮箱；不填时只写名字</T>
        </span>
      </div>
      <div className="hx-assist-pick" role="listbox" aria-label={t('最近提交的作者')}>
        {authors.map((a) => (
          <button
            key={a.name}
            type="button"
            role="option"
            aria-selected={taken.includes(a.name.toLowerCase())}
            disabled={taken.includes(a.name.toLowerCase())}
            onClick={() => {
              setMessage(addCoAuthor(message, { name: a.name, email: /^\S+@\S+$/.test(email.trim()) ? email : undefined }))
              setEmail('')
              close()
            }}
          >
            {a.name}
          </button>
        ))}
        {!authors.length && !note && (
          <span className="hx-assist-hint">
            <T>最近的提交里没有作者</T>
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * Under the commit form. With `lint` it shows type suggestions (from the staged files) and format hints for the
 * subject; always offers adding co-authors from recent authors; with `amend` it lists the staged files that the
 * amended commit takes in. `message` is the whole message (subject first); `setMessage` replaces it.
 */
export function CommitAssist({
  id,
  status,
  message,
  setMessage,
  amend,
  lint,
}: {
  id: string
  status: Status
  message: string
  setMessage: (m: string) => void
  amend: boolean
  lint: boolean
}) {
  const t = useTx()
  const [picking, setPicking] = useState(false)
  const staged = useMemo(() => status.changes.filter(STAGED), [status.changes])
  const hints = lint ? lintMessage(message) : []
  const current = parseConventional(message).type
  const suggested = useMemo(
    () => (lint ? suggestTypes(staged.map((c) => c.path)) : []),
    [lint, staged],
  )
  const coAuthors = coAuthorsOf(message)
  return (
    <div className="hx-assist" data-testid="commit-assist">
      {lint && (
        <div className="hx-assist-row" role="group" aria-label={t('提交类型建议')}>
          {[...new Set([...suggested, ...COMMIT_TYPES.slice(0, 7)])].slice(0, 8).map((type) => (
            <button
              key={type}
              type="button"
              className="hx-assist-chip"
              aria-pressed={current === type}
              data-suggested={suggested.includes(type) ? 'true' : undefined}
              onClick={() => setMessage(applyType(message, type))}
            >
              {type}
            </button>
          ))}
        </div>
      )}
      {hints.map((h) => (
        <div key={h.code} className="hx-assist-hint" data-level={h.level === 'info' ? undefined : h.level} role="status">
          <Hint code={h.code} />
        </div>
      ))}
      <div className="hx-assist-row">
        <button type="button" className="secondary" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <T>添加协作者</T>
        </button>
        {coAuthors.map((p) => (
          <span key={p.email ?? p.name}>{p.name}</span>
        ))}
      </div>
      {picking && (
        <AuthorPicker
          id={id}
          status={status}
          message={message}
          setMessage={setMessage}
          close={() => setPicking(false)}
        />
      )}
      {amend && (
        <div data-testid="amend-preview">
          <div className="hx-assist-hint">
            {staged.length ? (
              <T vars={{ n: staged.length }}>{'修改上次提交会并入 {n} 个已暂存的文件'}</T>
            ) : (
              <T>没有已暂存的文件，只会修改提交说明</T>
            )}
          </div>
          {!!staged.length && (
            <ul className="hx-assist-files" aria-label={t('将并入的已暂存文件')}>
              {staged.map((c) => (
                <li key={c.path}>
                  <b>{c.x}</b>
                  <span title={c.path}>{c.path}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
