// The history of a few lines (`git log -L`): the commits that changed them, each with the diff of those lines.
import { memo, useMemo } from 'react'
import { IconCommit, IconListTree, IconTextField } from '@/icons'
import type { LineHistoryEntry } from '@shared/ipc'
import { highlight, langOf, type State, type Token } from '@/lib/highlight'
import { better, useSyntax } from '@/lib/syntax'
import { parseDiff } from '@/lib/diffParse'
import { T, useTx } from '@/lib/i18n'
import { fullTime } from '@/lib/format'
import { Avatar } from '@/ui/Avatar'
import { Ago } from '@/ui/Ago'
import { EmptyState } from '@/ui/EmptyState'
import { tip } from '@/ui/Tooltip'
import { useRead } from '@/git/useRead'
import { type Shared, short } from './types'
import { PanelHead } from './Blame'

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

/** The rows of each hunk as the file read before the change and after it, for the full colouring. */
function sides(rows: Row[]) {
  const codes: string[] = []
  const at = new Map<number, number[]>()
  let before: string[] = []
  let after: string[] = []
  const close = () => {
    if (before.length || after.length) codes.push(before.join('\n'), after.join('\n'))
    before = []
    after = []
  }
  rows.forEach((row, i) => {
    if (row.kind === 'gap') return close()
    if (row.kind === 'note') return
    const code = codes.length
    // A line both sides have is read as part of the file after the change.
    at.set(i, row.kind === 'del' ? [code, before.length] : [code + 1, after.length])
    if (row.kind !== 'add') before.push(row.text)
    if (row.kind !== 'del') after.push(row.text)
  })
  close()
  return { codes, at }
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
  const { codes, at } = useMemo(() => sides(rows), [rows])
  const full = useSyntax(codes, path)
  const coloured = (row: Row, i: number) => {
    const place = at.get(i)
    return row.tokens && better(row.text, row.tokens, place && full?.[place[0]]?.[place[1]])
  }
  return (
    <li className="hx-blame-entry" data-hash={commit.hash}>
      <div className="hx-blame-entry-head">
        <Avatar name={commit.author} small />
        <div className="hx-blame-entry-text">
          <strong className="selectable" {...tip(commit.subject)}>
            {commit.subject}
          </strong>
          <span>
            {commit.author} · <span {...tip(fullTime(commit.date))}><Ago date={commit.date} /></span> · <code>{short(commit.hash)}</code>
          </span>
        </div>
        {shared.goto && (
          <button
            {...tip(t('在历史中查看此提交'))}
            aria-label={t('在历史中查看此提交')}
            onClick={() => shared.goto!(commit.hash)}
          >
            <IconCommit />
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
                    : coloured(row, i)?.map((tk, n) =>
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
        icon={<IconTextField />}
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
            {...tip(t('查看这个文件的 Blame'))}
            aria-label={t('查看这个文件的 Blame')}
            onClick={() => shared.open!({ kind: 'blame', path, hash })}
          >
            <IconListTree />
          </button>
        )}
      </PanelHead>
      {message ? (
        message
      ) : !data ? null : data.length === 0 ? (
        <EmptyState
          icon={<IconTextField aria-hidden="true" />}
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
