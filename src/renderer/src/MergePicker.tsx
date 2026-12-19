import { useContext, useState } from 'react'
import { Dialog, Leave } from './components'
import { useRead } from './WorkspaceDiff'
import { Ago } from './Ago'
import { T, useTx } from './i18n'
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
  const vars = { branch, current: status.branch, index: position?.index ?? 0, total: position?.total ?? 0 }
  return (
    <Dialog
      title={position ? '合并 {branch} 到 {current}（{index}/{total}）' : '合并 {branch} 到 {current}'}
      vars={vars}
      close={close}
    >
      <PickerBody {...props} />
    </Dialog>
  )
}

/** The dialog's content. It reads Leave inside Dialog, so its buttons use the dialog's exit animation. */
function PickerBody({ id, status, branch, position, submit, skip, close }: PickerProps) {
  const t = useTx()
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
  const hint = whole ? (
    <T vars={{ branch }}>{'{branch} 有超过 300 个待合并的提交，只能整个分支合并。'}</T>
  ) : open.length ? (
    <T vars={{ current: status.branch }}>
      {'取消勾选的提交不会合并到 {current}。全部勾选即整个分支合并，保留合并提交；只选部分时，所选提交会按原顺序逐个拣选，生成新的提交。冲突需要手动解决。'}
    </T>
  ) : data ? (
    <T vars={{ branch, current: status.branch }}>{'{branch} 的提交都已在 {current} 中，没有需要合并的内容。'}</T>
  ) : (
    <T vars={{ branch }}>{'正在读取 {branch} 的提交…'}</T>
  )
  return (
    <div className="pad merge-pick">
      <p>{hint}</p>
      {message}
      {list.length > 0 && (
        <>
          <div className="merge-tools">
            <button type="button" className="secondary" onClick={() => setLeft(new Set())}>
              <T>全选</T>
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!open.length}
              onClick={() => setLeft(new Set(open.map((x) => x.hash)))}
            >
              <T>全不选</T>
            </button>
          </div>
          <ul className="merge-list" aria-label={t('待合并的提交')}>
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
                    {c.applied ? <T>已有此更改</T> : c.author} · <Ago date={c.date} />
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
            <T>跳过</T>
          </button>
        )}
        <button type="button" className="secondary" data-autofocus onClick={() => leave(close)}>
          {position && position.total > 1 ? <T>全部取消</T> : <T>取消</T>}
        </button>
        <button type="button" className="primary" disabled={busy || !data || (!whole && picked.length === 0)} onClick={go}>
          {whole ? <T>整个分支合并</T> : <T vars={{ count: picked.length }}>{'合并 {count} 个提交'}</T>}
        </button>
      </footer>
    </div>
  )
}
