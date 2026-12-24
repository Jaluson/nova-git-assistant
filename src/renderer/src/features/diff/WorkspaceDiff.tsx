import { Fragment, type ReactNode, useContext, useMemo, useRef, useState } from 'react'
import { IconColumns, IconCopy, IconFold, IconMinus, IconMore, IconPilcrow, IconPlus, IconRows, IconUndo, IconWrap } from '@/icons'
import type { Command, Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { parseDiff } from '@/lib/diffParse'
import { fileKind, splitPath } from '@/lib/format'
import { useHeld } from '@/motion/held'
import { useSettle } from '@/motion/settle'
import type { Option } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import { diffOf, type Side, useRead } from '@/git/useRead'
import type { Menu } from '@/git/context'
import { Ui } from '@/git/services'
import { FileIcon } from '@/git/FileIcon'
import { PathLabel } from '@/git/PathLabel'
import { Stat } from '@/git/Stat'
import { DiffBody, type Patcher, type Selection } from './DiffBody'
import { BIG_DIFF, countLines } from './decorate'
import { ImagePreview } from './ImagePreview'

const FULL = 100000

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
  const [space, setSpace] = useState(false)
  const [extra, setExtra] = useState({ path: '', context: 3 })
  const context = extra.path === path ? extra.context : 3
  /** What the diff is of; a selection and the scroll place belong to one of these. */
  const place = JSON.stringify([side, path, hash, range])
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
  const expand = (more: number) =>
    setExtra({ path, context: more === Infinity ? FULL : Math.min(FULL, context + more) })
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
    [space ? '显示空白变化' : '忽略空白变化', () => setSpace(!space)],
    ...(context < FULL ? ([['显示完整文件', () => expand(Infinity)]] as Option[]) : []),
    ...(context !== 3 ? ([['恢复默认上下文', () => setExtra({ path, context: 3 })]] as Option[]) : []),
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
              split={split}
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
  const { value: shown, held, late } = useHeld({ content, parsed, path, oldPath, side, hash, range, place }, loading)
  const body = useRef<HTMLDivElement>(null)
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
          <button
            className="ws-tool ws-copy-lines"
            {...tip(t('复制选中的行（Esc 取消选择）'))}
            onClick={() => ui.copy(picked.map((l) => l.text).join('\n'))}
          >
            <IconCopy aria-hidden="true" />
            <T vars={{ count: picked.length }}>{'复制 {count} 行'}</T>
          </button>
        )}
        <span className="ws-diff-tools">
          <button
            className="ws-tool"
            aria-pressed={space}
            {...tip(space ? t('显示空白变化') : t('忽略空白变化'))}
            aria-label={t('忽略空白变化')}
            onClick={() => setSpace(!space)}
          >
            <IconPilcrow />
          </button>
          <button
            className="ws-tool"
            aria-pressed={wrap || split}
            disabled={split}
            {...tip(split ? t('并排视图总是自动换行') : wrap ? t('关闭自动换行') : t('自动换行'))}
            aria-label={t('自动换行')}
            onClick={() => ui.save({ wrap: !wrap })}
          >
            <IconWrap />
          </button>
          <button
            className="ws-tool"
            aria-pressed={split}
            {...tip(split ? t('切换为统一视图') : t('切换为并排视图'))}
            aria-label={t('并排视图')}
            onClick={() => ui.save({ split: !split })}
          >
            {split ? <IconColumns /> : <IconRows />}
          </button>
          {context !== 3 && (
            <button
              className="ws-tool"
              {...tip(t('恢复默认上下文'))}
              aria-label={t('恢复默认上下文')}
              onClick={() => setExtra({ path, context: 3 })}
            >
              <IconFold />
            </button>
          )}
        </span>
        <button className="ws-tool" {...tip(t('更多操作'))} aria-label={t('差异更多操作')} onClick={(e) => menu(e, actions)}>
          <IconMore />
        </button>
      </div>
      <div className="ws-diff-body" ref={body} inert={held || undefined} data-late={late || undefined}>
        {shown.content}
        {!flow && <div className="ws-overview-slot" />}
      </div>
    </section>
  )
}
