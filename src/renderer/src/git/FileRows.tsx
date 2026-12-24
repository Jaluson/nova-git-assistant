import type { MouseEvent, ReactNode } from 'react'
import type { DetailFile } from '@shared/ipc'
import { splitPath } from '@/lib/format'
import { Glide } from '@/ui/Glide'
import { tip } from '@/ui/Tooltip'
import { FileIcon } from './FileIcon'
import { PathLabel } from './PathLabel'
import { Stat } from './Stat'

/** The files of a commit, stash or comparison, one of them open. Holds `FileRow`s and the headings between them. */
export function FileRows({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <Glide data-list data-tip-side="right" className={('ws-files ' + className).trim()} chosen=".ws-file[data-current='true']">
      {children}
    </Glide>
  )
}

export function FileRow({
  file: f,
  current,
  pick,
  nested,
  onContextMenu,
}: {
  file: DetailFile
  current: boolean
  pick: (path: string) => void
  /** Under a heading that names its folder. */
  nested?: boolean
  onContextMenu?: (e: MouseEvent<HTMLElement>) => void
}) {
  return (
    <button
      type="button"
      className="ws-file"
      data-nested={nested || undefined}
      data-current={current}
      aria-pressed={current}
      onClick={() => pick(f.path)}
      onContextMenu={onContextMenu}
    >
      <b className="st" data-code={f.status}>
        {f.status}
      </b>
      {nested ? (
        <>
          <FileIcon path={f.path} />
          <span className="ws-path" {...tip(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)}>
            <span className="ws-name">{splitPath(f.path)[1]}</span>
          </span>
        </>
      ) : (
        <PathLabel path={f.path} oldPath={f.oldPath} />
      )}
      <Stat added={f.added} removed={f.removed} />
    </button>
  )
}
