// Owner: R7. Helpers under the commit form (F29-F31): format hints, co-authors and the amend preview.
import { useMemo, useState } from 'react'
import type { Status } from '../../../shared/ipc'
import { T, useTx, useTxPrimary } from '../i18n'
import { useRead } from '../WorkspaceDiff'
import {
  addCoAuthor,
  coAuthorsOf,
  distinctAuthors,
  lintMessage,
  type LintCode,
} from '../commitMessage'
import { isStaged } from '../format'
import '../styles/history-motion.css'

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
 * Between the message and the commit button, and only there when it has something to say. With `lint` it shows format
 * hints for the subject; it lists the co-authors, picks more from recent authors, and with `amend` lists the staged
 * files that the amended commit takes in. `message` is the whole message (subject first); `setMessage` replaces it.
 */
export function CommitAssist({
  id,
  status,
  message,
  setMessage,
  amend,
  lint,
  picking,
  close,
}: {
  id: string
  status: Status
  message: string
  setMessage: (m: string) => void
  amend: boolean
  lint: boolean
  /** The co-author picker is open (its button is in the form's last row); `close` shuts it after a pick. */
  picking: boolean
  close: () => void
}) {
  const t = useTx()
  const staged = useMemo(() => status.changes.filter(isStaged), [status.changes])
  const hints = lint ? lintMessage(message) : []
  const coAuthors = coAuthorsOf(message)
  if (!hints.length && !coAuthors.length && !picking && !amend) return null
  return (
    <div className="hx-assist" data-testid="commit-assist">
      {hints.map((h) => (
        <div key={h.code} className="hx-assist-hint" data-level={h.level === 'info' ? undefined : h.level} role="status">
          <Hint code={h.code} />
        </div>
      ))}
      {!!coAuthors.length && (
        <div className="hx-assist-row">
          <span className="hx-assist-hint">
            <T>协作者</T>
          </span>
          {coAuthors.map((p) => (
            <span key={p.email ?? p.name}>{p.name}</span>
          ))}
        </div>
      )}
      {picking && (
        <AuthorPicker
          id={id}
          status={status}
          message={message}
          setMessage={setMessage}
          close={close}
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
