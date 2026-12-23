// Owner: R6. How each commit of a rewrite changed (git range-diff), shown pair by pair.
import { IconArrowRight, IconClose } from '@/icons'
import { useMemo } from 'react'
import { T, useTx } from '@/lib/i18n'
import { stagger } from '@/motion/list'
import { EmptyState } from '@/ui/EmptyState'
import { tip } from '@/ui/Tooltip'
import { useRead } from '@/git/useRead'
import { parseRangeDiff, type RangePair } from './rebaseModel'
import { type Shared, short } from './types'

const MARKS: Record<RangePair['mark'], { label: string; text: string }> = {
  '=': { label: '未变', text: '=' },
  '!': { label: '有变化', text: '≠' },
  '<': { label: '已删除', text: '−' },
  '>': { label: '新增', text: '+' },
}

/** A line of a pair's diff-of-diff: its first character says whether it was added or removed in the rewrite. */
const kind = (line: string) => (line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : '')

function Pair({ pair, index }: { pair: RangePair; index: number }) {
  const t = useTx()
  const mark = MARKS[pair.mark]
  const head = (
    <>
      <span className="hx-rd-mark" data-mark={pair.mark} {...tip(t(mark.label))} aria-label={t(mark.label)}>
        {mark.text}
      </span>
      <span className="hx-rd-hash">
        {pair.left ? short(pair.left.hash) : '—'}
        <IconArrowRight aria-hidden="true" />
        {pair.right ? short(pair.right.hash) : '—'}
      </span>
      <span className="hx-rd-subject" {...tip(pair.subject)}>
        {pair.subject}
      </span>
    </>
  )
  if (!pair.body.length)
    return (
      <li className="hx-rd-pair" data-mark={pair.mark} style={stagger(index)}>
        <div className="hx-rd-line">{head}</div>
      </li>
    )
  return (
    <li className="hx-rd-pair" data-mark={pair.mark} style={stagger(index)}>
      <details open={pair.mark === '!'}>
        <summary className="hx-rd-line">{head}</summary>
        <pre className="hx-rd-body selectable">
          {pair.body.map((line, i) => (
            <span key={i} data-kind={kind(line)}>
              {line + '\n'}
            </span>
          ))}
        </pre>
      </details>
    </li>
  )
}

/**
 * The before/after view of a rewrite: `base` is the commit below the rewritten range, `before` the old tip and
 * `after` the new one.
 */
export function RangeDiff({
  shared,
  base,
  before,
  after,
  close,
}: {
  shared: Shared
  base: string
  before: string
  after: string
  close: () => void
}) {
  const t = useTx()
  const { data, message } = useRead(shared.id, shared.status, { op: 'rangeDiff', base, before, after }, 'rows')
  const pairs = useMemo(() => (data === undefined ? undefined : parseRangeDiff(data)), [data])
  const changed = pairs?.filter((p) => p.mark !== '=').length ?? 0
  return (
    <section className="hx-rd" data-testid="range-diff" aria-label={t('整理前后的对比')}>
      <header className="hx-panel-head">
        <strong>
          <T>整理前后的对比</T>
        </strong>
        {pairs && (
          <small>
            <T vars={{ count: pairs.length, changed }}>{'共 {count} 个提交，{changed} 个有变化'}</T>
          </small>
        )}
        <button className="hx-icon" onClick={close} aria-label={t('关闭')} {...tip(t('关闭'))}>
          <IconClose aria-hidden="true" />
        </button>
      </header>
      <div className="hx-rd-legend" aria-hidden="true">
        {(Object.keys(MARKS) as RangePair['mark'][]).map((m) => (
          <span key={m}>
            <i className="hx-rd-mark" data-mark={m}>
              {MARKS[m].text}
            </i>
            <T>{MARKS[m].label}</T>
          </span>
        ))}
      </div>
      <div className="hx-rd-scroll">
        {message ||
          (pairs && !pairs.length ? (
            <EmptyState title={<T>没有可比较的提交</T>} text={<T>这次整理前后没有对应的提交。</T>} />
          ) : (
            <ol className="hx-rd-list">{pairs?.map((p, i) => <Pair key={i} pair={p} index={i} />)}</ol>
          ))}
      </div>
    </section>
  )
}
