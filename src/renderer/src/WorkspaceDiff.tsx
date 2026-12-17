import { useEffect, useState } from 'react'
import type { Command, Output, Result, Status } from '../../shared/ipc'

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
      加载中…
    </div>
  ) : current.error ? (
    <div className="ws-note selectable" role="alert">
      {current.error} <button onClick={() => retry((n) => n + 1)}>重试</button>
    </div>
  ) : null
  return { data: current?.data, message }
}

function lines(text: string) {
  let before = 0,
    after = 0,
    inHunk = false
  return text.split('\n').map((line, i) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      before = Number(hunk[1])
      after = Number(hunk[2])
      inHunk = true
    } else if (!/^[ +\\-]/.test(line)) inHunk = false
    const kind =
      !inHunk || hunk || line.startsWith('\\')
        ? 'meta'
        : line.startsWith('+')
          ? 'add'
          : line.startsWith('-')
            ? 'del'
            : 'same'
    return (
      <div className={'ws-line ws-' + kind} key={i}>
        <span>{kind === 'same' || kind === 'del' ? before++ : ''}</span>
        <span>{kind === 'same' || kind === 'add' ? after++ : ''}</span>
        <code>{line}</code>
      </div>
    )
  })
}

export function WorkspaceDiff({
  id,
  status,
  path,
  side,
  hash,
}: {
  id: string
  status: Status
  path: string
  side: 'work' | 'index' | 'commit'
  hash?: string
}) {
  const { data, message } = useRead(id, status, { op: 'diff', path, side, hash })
  return (
    <section className="ws-diff">
      <div className="ws-bar">
        <span className="ws-clip selectable" title={path}>
          {path}
        </span>
        <small>{side === 'index' ? '已暂存' : side === 'work' ? '未暂存' : hash?.slice(0, 8)}</small>
      </div>
      {message ||
        (data ? (
          <div
            className="ws-code selectable"
            key={JSON.stringify([side, path, hash])}
            tabIndex={0}
            aria-label="文件差异"
          >
            {lines(data)}
          </div>
        ) : (
          <div className="ws-note">没有可显示的差异</div>
        ))}
    </section>
  )
}
