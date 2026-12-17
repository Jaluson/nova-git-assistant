import { useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  FileArchive,
  FileCode2,
  FileCog,
  FileImage,
  FileJson,
  FileText,
  File,
  FileType,
  RotateCw,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import type { Command, Output, Result, Status } from '../../shared/ipc'
import { parseDiff, type ParsedDiff } from './diffParse'
import { fileKind, splitPath, type FileKind } from './format'

type ReadCommand = Extract<Command, { op: keyof Output }>
export function useRead<C extends ReadCommand>(id: string, status: Status, command: C) {
  const key = JSON.stringify(command)
  const [attempt, retry] = useState(0)
  const [result, set] = useState<{
    key: string
    status: Status
    attempt: number
    data?: Result<C>
    error?: string
  }>()
  useEffect(() => {
    let active = true
    const request = { key, status, attempt }
    window.nova.run(id, JSON.parse(key) as C).then(
      (data) => {
        if (active) set({ ...request, data })
      },
      (error) => {
        if (active) set({ ...request, error: String(error) })
      },
    )
    return () => {
      active = false
    }
  }, [id, key, status, attempt])
  const current =
    result?.key === key && result.status === status && result.attempt === attempt ? result : undefined
  const message = !current ? (
    <div className="ws-note" role="status">
      <span className="spinner" aria-hidden="true" /> 加载中…
    </div>
  ) : current.error ? (
    <div className="ws-note ws-error selectable" role="alert">
      <TriangleAlert aria-hidden="true" />
      <span>{current.error.replace(/^Error: (?:Error invoking remote method '[^']+': )?(?:Error: )?/, '')}</span>
      <button className="secondary" onClick={() => retry((n) => n + 1)}>
        <RotateCw aria-hidden="true" />
        重试
      </button>
    </div>
  ) : null
  return { data: current?.data, message }
}

export const fileIcons: Record<FileKind, LucideIcon> = {
  code: FileCode2,
  data: FileJson,
  image: FileImage,
  doc: FileText,
  style: FileType,
  config: FileCog,
  archive: FileArchive,
  file: File,
}

/** File name in bold followed by its directory in a muted tone. */
export function PathLabel({ path, oldPath }: { path: string; oldPath?: string }) {
  const [dir, name] = splitPath(path)
  return (
    <span className="ws-path" title={oldPath ? `${oldPath} → ${path}` : path}>
      <span className="ws-name">{name}</span>
      {oldPath && <span className="ws-dir">← {oldPath}</span>}
      {dir && <span className="ws-dir">{dir.slice(0, -1)}</span>}
    </span>
  )
}

export function Stat({ added, removed }: { added: number; removed: number }) {
  if (added < 0) return <span className="stat muted">二进制</span>
  return (
    <span className="stat" aria-label={`新增 ${added} 行，删除 ${removed} 行`}>
      <span className="add">+{added}</span>
      <span className="del">−{removed}</span>
    </span>
  )
}

function DiffBody({ parsed }: { parsed: ParsedDiff }) {
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set())
  return (
    <>
      {!!parsed.notes.length && (
        <div className="ws-notes">
          {parsed.notes.map((n) => (
            <span key={n} className="chip">
              {n}
            </span>
          ))}
        </div>
      )}
      {parsed.binary ? (
        <div className="ws-empty">
          <File aria-hidden="true" />
          <strong>二进制文件</strong>
          <span>无法以文本显示差异，请在本地程序中查看。</span>
        </div>
      ) : !parsed.hunks.length ? (
        <div className="ws-empty">
          <FileText aria-hidden="true" />
          <strong>没有内容差异</strong>
          <span>{parsed.notes.length ? '只有文件属性发生了变化。' : '文件为空或内容未变化。'}</span>
        </div>
      ) : (
        <div className="ws-code selectable" tabIndex={0} aria-label="文件差异">
          {parsed.hunks.map((hunk, h) => {
            const fold = folded.has(h)
            return (
              <div className="ws-hunk" key={h}>
                <button
                  className="ws-hunk-head"
                  aria-expanded={!fold}
                  title={fold ? '展开此块' : '折叠此块'}
                  onClick={() =>
                    setFolded((prev) => {
                      const next = new Set(prev)
                      if (fold) next.delete(h)
                      else next.add(h)
                      return next
                    })
                  }
                >
                  <ChevronDown aria-hidden="true" />
                  <code>{hunk.header}</code>
                  {hunk.section && <span className="ws-clip">{hunk.section}</span>}
                </button>
                {!fold &&
                  hunk.lines.map((line, i) => (
                    <div className={'ws-line ws-' + (line.kind === 'note' ? 'eof' : line.kind)} key={i}>
                      <span className="ln">{line.old ?? ''}</span>
                      <span className="ln">{line.new ?? ''}</span>
                      <span className="sign">
                        {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}
                      </span>
                      <code>{line.text || ' '}</code>
                    </div>
                  ))}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

export function WorkspaceDiff({
  id,
  status,
  path,
  oldPath,
  side,
  hash,
}: {
  id: string
  status: Status
  path: string
  oldPath?: string
  side: 'work' | 'index' | 'commit'
  hash?: string
}) {
  const { data, message } = useRead(id, status, { op: 'diff', path, side, hash })
  const parsed = useMemo(() => (data ? parseDiff(data) : undefined), [data])
  const Icon = fileIcons[fileKind(path)]
  return (
    <section className="ws-diff">
      <div className="ws-bar">
        <Icon aria-hidden="true" className="ws-file-icon" />
        <PathLabel path={path} oldPath={oldPath} />
        {parsed && !parsed.binary && <Stat added={parsed.added} removed={parsed.removed} />}
        <span className="chip" data-side={side}>
          {side === 'index' ? '已暂存' : side === 'work' ? '未暂存' : hash?.slice(0, 8)}
        </span>
      </div>
      {message ||
        (data ? (
          <DiffBody key={JSON.stringify([side, path, hash])} parsed={parsed!} />
        ) : (
          <div className="ws-empty">
            <FileText aria-hidden="true" />
            <strong>没有可显示的差异</strong>
          </div>
        ))}
    </section>
  )
}
