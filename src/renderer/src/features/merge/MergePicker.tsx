import { useContext, useState } from 'react'
import type { Command, Status } from '@shared/ipc'
import { IconAlert } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { Dialog, Leave } from '@/ui/Dialog'
import { Ago } from '@/ui/Ago'
import { useMorph } from '@/motion/morph'
import { useRead } from '@/git/useRead'
import { IgnoredTag } from '@/git/IgnoredTag'
import { coversBranch, useIgnored, useIgnoredBranches } from '@/git/ignoredMerge'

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
 * ones are left out. All ticked is the ordinary whole-branch merge. Commits marked to stay out of merges start
 * unticked. Commits whose change HEAD already has cannot be ticked, since picking them again would add nothing. In a
 * batch, `position` says which branch this is; `skip` moves past it without merging, and `close` ends the whole batch.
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
  const ignored = useIgnored(id)
  const banned = coversBranch(useIgnoredBranches(id), status.branches, branch)
  const morph = useMorph()
  /**
   * The ticks the user set. Everything else follows the mark: ticked unless the commit is to stay out of merges, so a
   * new commit arriving is ticked too. Nothing of a marked branch starts ticked.
   */
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const [busy, setBusy] = useState(false)
  const whole = !!data?.more
  const list = data && !whole ? data.commits : []
  const open = list.filter((c) => !c.applied)
  const ticked = (hash: string) => ticks.get(hash) ?? !(banned || ignored.has(hash))
  const picked = open.filter((c) => ticked(c.hash))
  const marked = open.filter((c) => ignored.has(c.hash)).length
  // Git's merge is refused then (main/git), so it is said here, before commits are chosen for nothing.
  const dirty = status.changes.some((f) => f.x !== '?')
  const toggle = (hash: string) => setTicks(new Map(ticks).set(hash, !ticked(hash)))
  const tickAll = (on: boolean) => setTicks(new Map(open.map((c) => [c.hash, on])))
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
      {dirty && (
        <p ref={morph} className="merge-blocked" role="alert">
          <IconAlert aria-hidden="true" />
          <T>合并前请先提交或储藏已跟踪文件的更改</T>
        </p>
      )}
      {banned && (
        <p ref={morph} className="merge-banned">
          <T vars={{ branch }}>{'{branch} 已标记为忽略合并，提交默认全部不勾选。'}</T>
        </p>
      )}
      {!banned && marked > 0 && (
        <p ref={morph}>
          <T vars={{ count: marked }}>{'{count} 个提交已标记为忽略合并，默认不勾选。'}</T>
        </p>
      )}
      {whole && ignored.size > 0 && (
        <p ref={morph}>
          <T>整个分支合并时，其中已标记忽略的提交也会一起合并进来。</T>
        </p>
      )}
      {message}
      {list.length > 0 && (
        <>
          <div className="merge-tools">
            <button type="button" className="secondary" onClick={() => tickAll(true)}>
              <T>全选</T>
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!open.length}
              onClick={() => tickAll(false)}
            >
              <T>全不选</T>
            </button>
          </div>
          <ul className="merge-list" aria-label={t('待合并的提交')}>
            {list.map((c) => (
              <li key={c.hash} data-applied={c.applied || undefined} data-ignored={ignored.has(c.hash) || undefined}>
                <label>
                  <input
                    type="checkbox"
                    disabled={c.applied}
                    checked={!c.applied && ticked(c.hash)}
                    onChange={() => toggle(c.hash)}
                  />
                  <code>{c.hash.slice(0, 8)}</code>
                  <span className="merge-subject">{c.subject}</span>
                  <small>
                    {c.applied ? <T>已有此更改</T> : c.author} · <Ago date={c.date} />{' '}
                    <IgnoredTag marked={ignored.has(c.hash)} />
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
        <button type="button" className="primary" disabled={busy || dirty || !data || (!whole && picked.length === 0)} onClick={go} aria-busy={busy || undefined}>
          {busy && <span className="spinner" aria-hidden="true" />}
          {whole ? <T>整个分支合并</T> : <T vars={{ count: picked.length }}>{'合并 {count} 个提交'}</T>}
        </button>
      </footer>
    </div>
  )
}
