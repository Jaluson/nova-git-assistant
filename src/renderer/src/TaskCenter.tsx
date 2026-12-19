import { useEffect, useId, useRef, useState } from 'react'
import { ListTodo, X } from 'lucide-react'
import type { Repo, TaskInfo } from '../../shared/ipc'
import { useFlip } from './flip'
import { opName } from './ops'
import { errorText } from './session'
import './multi.css'

const api = window.nova

/** Write and network tasks across all repositories, as the main process reports them. */
export function useTasks() {
  const [tasks, setTasks] = useState<TaskInfo[]>([])
  useEffect(() => api.onTasks(setTasks), [])
  return tasks
}

function elapsed(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`
}

/**
 * Status bar button listing what runs in the background: tasks of other repositories, and
 * anything queued behind the network limit. Each task can be cancelled on its own.
 */
export function TaskCenter({
  tasks,
  repos,
  current,
  onError,
}: {
  tasks: TaskInfo[]
  repos: Repo[]
  current: string
  onError: (message: string) => void
}) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  // A task that finishes slides the rest up rather than leaving a gap that jumps.
  useFlip(list)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!open) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [open])
  useEffect(() => {
    const el = list.current!
    const toggle = (e: Event) => setOpen((e as ToggleEvent).newState === 'open')
    el.addEventListener('toggle', toggle)
    return () => el.removeEventListener('toggle', toggle)
  }, [])
  // The open repository's own task already shows at the end of the status bar.
  const background = tasks.filter((t) => t.repo !== current || t.state === 'queued')
  useEffect(() => {
    if (!tasks.length && list.current?.matches(':popover-open')) list.current.hidePopover()
  }, [tasks.length])
  const name = (t: TaskInfo) => repos.find((r) => r.id === t.repo)?.name ?? (t.op === 'clone' ? '新仓库' : '应用')
  const queued = tasks.filter((t) => t.state === 'queued').length
  return (
    <>
      <button
        className="task-center"
        popoverTarget={id}
        hidden={!background.length}
        aria-label={`后台任务 ${tasks.length} 个${queued ? `，${queued} 个排队中` : ''}`}
        title="正在进行和排队中的 Git 任务"
      >
        <ListTodo />
        <span className="num">{tasks.length}</span>
        {!!queued && <small>排队 {queued}</small>}
      </button>
      <div ref={list} id={id} popover="auto" className="task-list" role="dialog" aria-label="后台任务">
        <header>
          <strong>后台任务</strong>
          <small>同时最多 4 个网络操作，其余排队</small>
        </header>
        {tasks.map((t) => (
          <div key={t.id} className="task-row" data-state={t.state} data-current={t.repo === current || undefined}>
            <span className="task-dot" aria-hidden="true" />
            <span className="task-repo" title={repos.find((r) => r.id === t.repo)?.path}>
              {name(t)}
            </span>
            <span className="task-op">{opName(t.op)}</span>
            <small className="task-time">{t.state === 'queued' ? '排队中' : elapsed(now - t.started)}</small>
            <button
              title="取消此任务"
              aria-label={`取消 ${name(t)} 的 ${opName(t.op)}`}
              onClick={() => api.cancelTask(t.id).catch((e) => onError(errorText(e)))}
            >
              <X />
            </button>
          </div>
        ))}
        {!tasks.length && <div className="hint">没有进行中的任务</div>}
      </div>
    </>
  )
}
