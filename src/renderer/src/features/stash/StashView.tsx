import { useState } from 'react'
import type { Command, Status } from '@shared/ipc'
import { nameError } from '@shared/names'
import { T } from '@/lib/i18n'
import { Dialog, type Form } from '@/ui/Dialog'
import type { Stash } from '@/git/context'
import { useRead } from '@/git/useRead'
import { PathLabel } from '@/git/PathLabel'
import { Stat } from '@/git/Stat'
import { WorkspaceDiff } from '@/features/diff'

/** Read-only view of what a stash holds, with the actions that make use of it. */
export function StashView({
  id,
  status,
  stash,
  write,
  prompt,
  close,
}: {
  id: string
  status: Status
  stash: Stash
  write: (c: Command) => void
  prompt: (f: Form) => void
  close: () => void
}) {
  // A stash is a commit whose first parent is where it was made, so the commit readers show its changes.
  const { data, message } = useRead(id, status, { op: 'detail', hash: stash.hash })
  const [picked, pick] = useState('')
  const files = data?.files ?? []
  const path = files.some((f) => f.path === picked) ? picked : (files[0]?.path ?? '')
  const file = files.find((f) => f.path === path)
  // Git words a work-in-progress stash as "WIP on <branch>: <commit>"; the prefix is translated, the rest is kept.
  const wip = /^WIP on [^:]+: /.test(stash.message)
  const label = stash.message.replace(/^On [^:]+: /, '').replace(/^WIP on [^:]+: /, '')
  return (
    <Dialog title={wip ? '储藏 · 进行中: {label}' : '储藏 · {label}'} vars={{ label }} close={close}>
      <div className="pad stash-view">
        {message}
        {data && !files.length && (
          <p>
            <T>这条储藏没有可显示的文件变化（可能只含未跟踪文件）。</T>
          </p>
        )}
        {!!files.length && (
          <div className="stash-body">
            <div data-list className="ws-files">
              {files.map((f) => (
                <button
                  key={f.path}
                  className="ws-file"
                  aria-pressed={f.path === path}
                  data-current={f.path === path}
                  onClick={() => pick(f.path)}
                >
                  <b className="st" data-code={f.status}>
                    {f.status}
                  </b>
                  <PathLabel path={f.path} oldPath={f.oldPath} />
                  <Stat added={f.added} removed={f.removed} />
                </button>
              ))}
            </div>
            {file && (
              <WorkspaceDiff
                id={id}
                status={status}
                path={file.path}
                oldPath={file.oldPath}
                hash={stash.hash}
                side="commit"
                menu={() => {}}
                flow
              />
            )}
          </div>
        )}
        <footer>
          <button
            className="secondary"
            onClick={() => {
              close()
              write({ op: 'stashApply', index: stash.index, hash: stash.hash })
            }}
          >
            <T>应用（保留）</T>
          </button>
          <button
            className="secondary"
            onClick={() => {
              close()
              prompt({
                title: '从储藏创建分支',
                hint: '新分支从储藏时的提交开始，应用储藏内容并删除这条储藏。',
                fields: [
                  {
                    label: '分支名称',
                    validate: (v) =>
                      nameError(v) || (status.branches.some((b) => !b.remote && b.name === v) ? '已有同名分支' : ''),
                  },
                ],
                confirm: '创建并应用',
                submit: ([name]) => write({ op: 'stashBranch', name, index: stash.index, hash: stash.hash }),
              })
            }}
          >
            <T>创建分支…</T>
          </button>
          <button
            className="primary"
            onClick={() => {
              close()
              write({ op: 'stashPop', index: stash.index, hash: stash.hash })
            }}
          >
            <T>弹出（恢复并删除）</T>
          </button>
        </footer>
      </div>
    </Dialog>
  )
}
