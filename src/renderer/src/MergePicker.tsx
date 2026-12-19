import { useContext, useState } from 'react'
import { Dialog, Leave } from './components'
import { useRead } from './WorkspaceDiff'
import { Ago } from './Ago'
import type { Command, Status } from '../../shared/ipc'

type PickerProps = {
  id: string
  status: Status
  branch: string
  position?: { index: number; total: number }
  /** Receives the confirmed merge; the owner runs it and decides what comes next. */
  submit: (c: Command) => void
  skip?: () => void
  close: () => void
}

/**
 * Merging one branch into the current one, with a choice of commits. Ticked commits are brought in; unticked
 * ones are left out. All ticked is the ordinary whole-branch merge. Commits whose change HEAD already has
 * cannot be ticked, since picking them again would add nothing. In a batch, `position` says which branch this
 * is; `skip` moves past it without merging, and `close` ends the whole batch.
 */
export function MergePicker(props: PickerProps) {
  const { branch, status, position, close } = props
  return (
    <Dialog title={`合并 ${branch} 到 ${status.branch}${position ? `（${position.index}/${position.total}）` : ''}`} close={close}>
      <PickerBody {...props} />
    </Dialog>
  )
}

/** The dialog's content. It reads Leave inside Dialog, so its buttons use the dialog's exit animation. */
function PickerBody({ id, status, branch, position, submit, skip, close }: PickerProps) {
  const leave = useContext(Leave)
  const { data, message } = useRead(id, status, { op: 'mergeCandidates', name: branch }, 'rows')
  /** Commits the user unticked. Everything else starts ticked, so a new commit arriving is ticked too. */
  const [left, setLeft] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const whole = !!data?.more
  const list = data && !whole ? data.commits : []
  const open = list.filter((c) => !c.applied)
  const picked = open.filter((c) => !left.has(c.hash))
  const toggle = (hash: string) =>
    setLeft((prev) => {
      const next = new Set(prev)
      if (next.has(hash)) next.delete(hash)
      else next.add(hash)
      return next
    })
  const go = () => {
    if (busy) return
    setBusy(true)
    const c: Command = whole
      ? { op: 'merge', name: branch }
      : { op: 'merge', name: branch, pick: { shown: open.map((x) => x.hash), ticked: picked.map((x) => x.hash) } }
    leave(() => submit(c))
  }
  const hint = whole
    ? `${branch} 有超过 300 个待合并的提交，只能整个分支合并。`
    : open.length
      ? `取消勾选的提交不会合并到 ${status.branch}。全部勾选即整个分支合并，保留合并提交；只选部分时，所选提交会按原顺序逐个拣选，生成新的提交。冲突需要手动解决。`
      : data
        ? `${branch} 的提交都已在 ${status.branch} 中，没有需要合并的内容。`
        : `正在读取 ${branch} 的提交…`
  return (
    <div className="pad merge-pick">
      <p>{hint}</p>
      {message}
      {list.length > 0 && (
        <>
          <div className="merge-tools">
            <button type="button" className="secondary" onClick={() => setLeft(new Set())}>
              全选
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!open.length}
              onClick={() => setLeft(new Set(open.map((x) => x.hash)))}
            >
              全不选
            </button>
          </div>
          <ul className="merge-list" aria-label="待合并的提交">
            {list.map((c) => (
              <li key={c.hash} data-applied={c.applied || undefined}>
                <label>
                  <input
                    type="checkbox"
                    disabled={c.applied}
                    checked={!c.applied && !left.has(c.hash)}
                    onChange={() => toggle(c.hash)}
                  />
                  <code>{c.hash.slice(0, 8)}</code>
                  <span className="merge-subject">{c.subject}</span>
                  <small>
                    {c.applied ? '已有此更改' : c.author} · <Ago date={c.date} />
                  </small>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <footer>
        {skip && (
          <button type="button" className="secondary" onClick={() => leave(skip)}>
            跳过
          </button>
        )}
        <button type="button" className="secondary" data-autofocus onClick={() => leave(close)}>
          {position && position.total > 1 ? '全部取消' : '取消'}
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !data || (!whole && picked.length === 0)}
          onClick={go}
        >
          {whole ? '整个分支合并' : `合并 ${picked.length} 个提交`}
        </button>
      </footer>
    </div>
  )
}
