// Owner: R5. The history of a few lines (`git log -L`): the commits that changed them, each with the diff of those lines.
import { memo, useMemo } from 'react'
import { GitCommitHorizontal, ListTree, TextCursorInput } from 'lucide-react'
import type { LineHistoryEntry } from '../../../shared/ipc'
import { useRead } from '../WorkspaceDiff'
import { Avatar } from '../components'
import { Ago } from '../Ago'
import { parseDiff } from '../diffParse'
import { fullTime } from '../format'
import { highlight, langOf, type State, type Token } from '../highlight'
import { T, useTx } from '../i18n'
import { EmptyState } from './States'
import { PanelHead } from './Blame'
import { short, type Shared } from './types'
import '../styles/history-blame.css'

/** Lines drawn per commit; a log -L diff of a big function can be long. */
const MAX_LINES = 300

type Row = { kind: 'add' | 'del' | 'same' | 'note' | 'gap'; text: string; old?: number; new?: number; tokens?: Token[] }

/** Flattens a log -L diff into coloured rows. Read-only: nothing here changes the repository. */
export function diffRows(diff: string, path: string): { rows: Row[]; more: number } {
  const parsed = parseDiff(diff)
  const lang = langOf(path)
  const rows: Row[] = []
  let more = 0
  for (const hunk of parsed.hunks) {
    if (rows.length >= MAX_LINES) {
      more += hunk.lines.length
      continue
    }
    rows.push({ kind: 'gap', text: `${hunk.header} ${hunk.section}`.trim() })
    // The state of a block comment or string carries from one line to the next within a hunk.
    let before: State = ''
    let after: State = ''
    for (const line of hunk.lines) {
      if (line.kind === 'note') {
        rows.push({ kind: 'note', text: line.text })
        continue
      }
      if (rows.length >= MAX_LINES) {
        more++
        continue
      }
      const side = line.kind === 'del' ? before : after
      const result = highlight(line.text, lang, side)
      if (line.kind !== 'add') before = result.state
      if (line.kind !== 'del') after = result.state
      rows.push({ kind: line.kind, text: line.text, old: line.old, new: line.new, tokens: result.tokens })
    }
  }
  return { rows, more }
}

const Entry = memo(function Entry({
  entry,
  path,
  shared,
}: {
  entry: LineHistoryEntry
  path: string
  shared: Shared
}) {
  const t = useTx()
  const { commit } = entry
  const { rows, more } = useMemo(() => diffRows(entry.diff, path), [entry.diff, path])
  return (
    <li className="hx-blame-entry" data-hash={commit.hash}>
      <div className="hx-blame-entry-head">
        <Avatar name={commit.author} small />
        <div className="hx-blame-entry-text">
          <strong className="selectable" title={commit.subject}>
            {commit.subject}
          </strong>
          <span>
            {commit.author} · <span title={fullTime(commit.date)}><Ago date={commit.date} /></span> · <code>{short(commit.hash)}</code>
          </span>
        </div>
        {shared.goto && (
          <button
            title={t('在历史中查看此提交')}
            aria-label={t('在历史中查看此提交')}
            onClick={() => shared.goto!(commit.hash)}
          >
            <GitCommitHorizontal />
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="hx-blame-hint">
          <T>这一步没有可显示的行改动。</T>
        </p>
      ) : (
        <div className="hx-blame-snippet selectable" role="table" aria-label={t('这几行在此提交中的改动')}>
          {rows.map((row, i) =>
            row.kind === 'gap' ? (
              <div key={i} className="hx-blame-snippet-gap" role="row">
                {row.text}
              </div>
            ) : (
              <div key={i} className={'hx-blame-snippet-row ' + row.kind} role="row">
                <span className="hx-blame-snippet-num" aria-hidden="true">
                  {row.old ?? ''}
                </span>
                <span className="hx-blame-snippet-num" aria-hidden="true">
                  {row.new ?? ''}
                </span>
                <span className="hx-blame-snippet-sign" aria-hidden="true">
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
                </span>
                <code>
                  {row.kind === 'note'
                    ? row.text
                    : row.tokens?.map((tk, n) =>
                        tk.cls ? (
                          <span key={n} className={'tk-' + tk.cls}>
                            {tk.text}
                          </span>
                        ) : (
                          tk.text
                        ),
                      )}
                  {!row.text && ' '}
                </code>
              </div>
            ),
          )}
          {more > 0 && (
            <div className="hx-blame-snippet-gap">
              <T vars={{ count: more }}>{'还有 {count} 行未显示'}</T>
            </div>
          )}
        </div>
      )}
    </li>
  )
})

export function LineHistory(props: { shared: Shared; path: string; from: number; to: number; hash?: string; close: () => void }) {
  const { shared, path, from, to, hash, close } = props
  const t = useTx()
  const { data, message } = useRead(shared.id, shared.status, { op: 'lineHistory', path, from, to, hash }, 'rows')
  return (
    <section
      className="hx-blame-panel"
      data-testid="line-history"
      aria-label={t('行历史：{path}', { path })}
    >
      <PanelHead
        icon={<TextCursorInput />}
        title={path}
        sub={
          <>
            <T vars={{ from, to }}>{'第 {from}–{to} 行的历史'}</T>
            {hash && (
              <>
                {' · '}
                <T vars={{ hash: short(hash) }}>{'位于提交 {hash}'}</T>
              </>
            )}
          </>
        }
        close={close}
      >
        {shared.open && (
          <button
            title={t('查看这个文件的 Blame')}
            aria-label={t('查看这个文件的 Blame')}
            onClick={() => shared.open!({ kind: 'blame', path, hash })}
          >
            <ListTree />
          </button>
        )}
      </PanelHead>
      {message ? (
        message
      ) : !data ? null : data.length === 0 ? (
        <EmptyState
          icon={<TextCursorInput aria-hidden="true" />}
          title={<T>没有找到这几行的历史</T>}
          text={<T>这些行可能还没有提交过，或所选范围超出了文件。</T>}
        />
      ) : (
        <ol className="hx-blame-entries" aria-label={t('改动过这几行的提交')}>
          {data.map((entry) => (
            <Entry key={entry.commit.hash} entry={entry} path={path} shared={shared} />
          ))}
          {data.length >= 100 && (
            <li className="hx-blame-hint">
              <T>最多显示 100 条。</T>
            </li>
          )}
        </ol>
      )}
    </section>
  )
}
