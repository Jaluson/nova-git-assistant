import { Fragment, type ReactNode, useContext, useMemo, useRef, useState } from 'react'
import { Glyph, IconClose, IconFold, IconMinus, IconMore, IconPilcrow, IconPlus, IconSparkle, IconUndo } from '@/icons'
import type { Command, Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { parseDiff } from '@/lib/diffParse'
import { fileKind, splitPath } from '@/lib/format'
import { single } from '@/lib/press'
import { useHeld } from '@/motion/held'
import { useSettle } from '@/motion/settle'
import { useSwap } from '@/motion/swap'
import type { Option } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import { diffOf, type Side, useRead } from '@/git/useRead'
import type { Menu } from '@/git/context'
import { Ui } from '@/git/services'
import { FileIcon } from '@/git/FileIcon'
import { PathLabel } from '@/git/PathLabel'
import { Stat } from '@/git/Stat'
import { AiPanel } from '@/git/AiPanel'
import { DiffBody, type Patcher, type Selection } from './DiffBody'
import { BIG_DIFF, countLines } from './decorate'
import { CopyButton } from '@/ui/CopyButton'
import { ImagePreview } from './ImagePreview'

const FULL = 100000
/**
 * How long the diff before stands in. Longer than elsewhere: a repository switched to starts several Git processes at
 * once, its first diff among them, which can then take just over HOLD_MS and flash the placeholder for a frame.
 */
const HOLD_DIFF_MS = 600

export function WorkspaceDiff({
  id,
  status,
  path,
  oldPath,
  side,
  hash,
  menu,
  flow = false,
  write,
  busy = false,
  range,
}: {
  id: string
  status: Status
  path: string
  oldPath?: string
  side: Side
  /** Shows the change of this file between two branches (from where they split) instead. */
  range?: { base: string; head: string }
  hash?: string
  menu: Menu
  /** Inside a page that scrolls as a whole (commit detail) rather than in its own pane. */
  flow?: boolean
  /** Runs a Git write; given only where line-level staging makes sense. */
  write?: (c: Command) => Promise<string | null>
  busy?: boolean
}) {
  const t = useTx()
  const ui = useContext(Ui)!
  const { wrap, split } = ui.prefs
  const body = useRef<HTMLDivElement>(null)
  /** How the lines are laid out on screen: the other way waits until this one has faded. */
  const layout = useSwap(split, () => (body.current ? [body.current] : undefined))
  const [space, setSpace] = useState(false)
  /** The diff an explanation was asked about. */
  const [explaining, explain] = useState<string>()
  const [answering, setAnswering] = useState(false)
  const [extra, setExtra] = useState({ path: '', context: 3 })
  const context = extra.path === path ? extra.context : 3
  /** What the diff is of; a selection and the scroll place belong to one of these. */
  const place = JSON.stringify([side, path, hash, range])
  // Another diff drops the question, so coming back to this one sends nothing by itself.
  if (explaining && explaining !== place) explain(undefined)
  const [selection, select] = useState<Selection & { place: string }>()
  const options = { ...(context !== 3 && { context }), ...(space && { ignoreSpace: true }) }
  const command = range
    ? { op: 'compareDiff' as const, ...range, path, ...options }
    : { ...diffOf(path, side, hash), ...options }
  const { data, message, loading } = useRead(id, status, command as Extract<Command, { op: 'diff' }>, 'code')
  const parsed = useMemo(() => (data ? parseDiff(data) : undefined), [data])
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const big = !!parsed && countLines(parsed.hunks) > BIG_DIFF
  const image = !range && fileKind(path) === 'image' && !!parsed?.binary
  // Hunks and line numbers can move when the context or whitespace setting changes.
  const showContext = (lines: number) => {
    select(undefined)
    setExtra({ path, context: Math.min(FULL, lines) })
  }
  const expand = (more: number) => showContext(context + more)
  const resetContext = () => showContext(3)
  const toggleSpace = () => {
    select(undefined)
    setSpace(!space)
  }
  const current = selection?.place === place ? selection : undefined
  const picked = current && parsed?.hunks[current.hunk]?.lines.slice(current.from, current.to + 1)
  // Line and hunk operations need the plain 3-line diff the main process regenerates, and a file that exists on both sides.
  const patchable =
    !!write &&
    side !== 'commit' &&
    context === 3 &&
    !space &&
    !!parsed &&
    !parsed.binary &&
    !parsed.notes.some((n) => /^(新文件|已删除|重命名|复制)/.test(n.text)) &&
    !oldPath &&
    !status.changes.find((c) => c.path === path)?.conflict
  const patcher: Patcher | undefined = patchable
    ? {
        side: side as 'work' | 'index',
        busy,
        run: (mode, hunk, from, to, header) => {
          select(undefined)
          void write!({ op: 'patch', path, mode, hunk, from, to, header })
        },
      }
    : undefined
  const pickedChange = current && picked?.some((l) => l.kind === 'add' || l.kind === 'del')
  const actions: Option[] = [
    [split ? '统一视图' : '并排视图', () => ui.save({ split: !split })],
    [wrap ? '关闭自动换行' : '开启自动换行', () => ui.save({ wrap: !wrap })],
    [space ? '显示空白变化' : '忽略空白变化', toggleSpace],
    ...(context < FULL ? ([['显示完整文件', () => expand(Infinity)]] as Option[]) : []),
    ...(context !== 3 ? ([['恢复默认上下文', resetContext]] as Option[]) : []),
    ['复制相对路径', () => ui.copy(path)],
    ['复制文件名', () => ui.copy(splitPath(path)[1])],
    ...(side !== 'commit'
      ? ([
          ['在外部编辑器中打开', () => ui.edit(path)],
          ['在资源管理器中显示', () => ui.reveal(path)],
        ] as Option[])
      : []),
  ]
  const content: ReactNode =
    message ||
      (parsed ? (
        image ? (
          // Keyed like the text diff: another image starts over instead of taking on the state of the one before.
          <ImagePreview
            key={place}
            id={id}
            status={status}
            path={path}
            oldPath={oldPath}
            side={side}
            hash={hash}
          />
        ) : (
          <Fragment key={place}>
            {(!!parsed.notes.length || big) && (
              <div className="ws-notes">
                {big && (
                  <span className="chip" {...tip(t('差异超过 4000 行，为保持流畅已关闭语法高亮和行内差异'))}>
                    <T>大文件：已简化显示</T>
                  </span>
                )}
                {parsed.notes.map((n) => (
                  <span key={n.text + JSON.stringify(n.vars ?? {})} className="chip">
                    <T vars={n.vars}>{n.text}</T>
                  </span>
                ))}
              </div>
            )}
            <DiffBody
              parsed={parsed}
              path={path}
              wrap={wrap}
              split={layout}
              flow={flow}
              expand={context < FULL ? expand : undefined}
              selection={current}
              select={(s) => select(s && { ...s, place })}
              patcher={patcher}
              root={root}
            />
          </Fragment>
        )
      ) : null)
  // Keep the file label, counts and lines together until the next diff is ready.
  // Actions still target the new request, so don't offer them under the previous file's name.
  const { value: shown, held, late } = useHeld({ content, parsed, path, oldPath, side, hash, range, place }, loading, HOLD_DIFF_MS)
  useSettle(body, shown.side + shown.path, JSON.stringify([shown.hash, shown.range]))
  return (
    <section className="ws-diff" data-flow={flow || undefined} ref={setRoot}>
      <div className="ws-bar" inert={(held && shown.place !== place) || undefined} onContextMenu={(e) => menu(e, actions)}>
        <FileIcon path={shown.path} />
        <PathLabel path={shown.path} oldPath={shown.oldPath} />
        {shown.parsed && !shown.parsed.binary && <Stat added={shown.parsed.added} removed={shown.parsed.removed} />}
        <span className="chip" data-side={shown.side}>
          {shown.range ? (
            `${shown.range.base}...${shown.range.head}`
          ) : shown.side === 'index' ? (
            <T>已暂存</T>
          ) : shown.side === 'work' ? (
            <T>未暂存</T>
          ) : (
            shown.hash?.slice(0, 8)
          )}
        </span>
        {pickedChange && patcher && !split && (
          <span className="ws-line-actions">
            <button
              disabled={busy}
              onClick={() =>
                patcher.run(
                  side === 'work' ? 'stage' : 'unstage',
                  current.hunk,
                  current.from,
                  current.to,
                  parsed!.hunks[current.hunk].header,
                )
              }
            >
              {side === 'work' ? <IconPlus aria-hidden="true" /> : <IconMinus aria-hidden="true" />}
              {side === 'work' ? <T>暂存选中行</T> : <T>取消暂存选中行</T>}
            </button>
            {side === 'work' && (
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  patcher.run('discard', current.hunk, current.from, current.to, parsed!.hunks[current.hunk].header)
                }
              >
                <IconUndo aria-hidden="true" />
                <T>丢弃选中行</T>
              </button>
            )}
          </span>
        )}
        {picked && (
          <CopyButton
            className="ws-tool ws-copy-lines"
            {...tip(t('复制选中的行（Esc 取消选择）'))}
            copy={() => ui.copy(picked.map((l) => l.text).join('\n'))}
          >
            <T vars={{ count: picked.length }}>{'复制 {count} 行'}</T>
          </CopyButton>
        )}
        {/* Non-default views disable line actions. Make the way back visible beside the diff. */}
        {context !== 3 && (
          <button className="ws-tool ws-diff-reset" aria-label={t('恢复默认上下文')} {...tip(t('恢复默认上下文'))} onClick={resetContext}>
            <IconFold aria-hidden="true" />
            <span><T>{context === FULL ? '完整文件' : '已展开上下文'}</T></span>
            <IconClose aria-hidden="true" />
          </button>
        )}
        {space && (
          <button className="ws-tool ws-diff-reset" aria-label={t('显示空白变化')} {...tip(t('显示空白变化'))} onClick={toggleSpace}>
            <IconPilcrow aria-hidden="true" />
            <span><T>已忽略空白</T></span>
            <IconClose aria-hidden="true" />
          </button>
        )}
        <div className="tray ws-diff-tray">
          <span className="ws-diff-tools">
            {!shown.range && !shown.parsed?.binary && (
              <button
                className="ws-tool"
                aria-pressed={explaining === place}
                data-ai-busy={answering || undefined}
                disabled={!parsed || loading}
                {...tip(t('AI 解释改动'))}
                aria-label={t('AI 解释改动')}
                onClick={single(() => explain(explaining === place ? undefined : place))}
              >
                <IconSparkle />
              </button>
            )}
            <button
              className="ws-tool"
              aria-pressed={split}
              {...tip(split ? t('切换为统一视图') : t('切换为并排视图'))}
              aria-label={t('并排视图')}
              onClick={() => ui.save({ split: !split })}
            >
              <Glyph name={split ? 'columns' : 'rows'} />
            </button>
          </span>
          <button className="ws-tool" {...tip(t('更多操作'))} aria-label={t('差异更多操作')} onClick={(e) => menu(e, actions, t('更多操作'))}>
            <IconMore />
          </button>
        </div>
      </div>
      {explaining === place && !range && (
        <AiPanel
          key={place}
          title="AI 解释改动"
          request={(job) => ({ op: 'explain', repo: id, job, target: { kind: 'file', path, side, hash } })}
          close={() => explain(undefined)}
          working={setAnswering}
        />
      )}
      <div className="ws-diff-body" ref={body} inert={held || undefined} data-late={late || undefined}>
        {shown.content}
        {!flow && <div className="ws-overview-slot" />}
      </div>
    </section>
  )
}
