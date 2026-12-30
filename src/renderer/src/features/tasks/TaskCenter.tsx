import { useEffect, useId, useRef, useState } from 'react'
import { IconClose, IconTasks } from '@/icons'
import type { Repo, TaskInfo } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { useFlip } from '@/motion/flip'
import { tip } from '@/ui/Tooltip'
import { FloatGlass } from '@/ui/Glass'
import { opName } from '@/git/ops'
import { errorText } from '@/git/session'
import { NoTasksArt } from '@/art'

const api = window.nova

/**
 * Write and network tasks across all repositories that have something to show: one still being
 * checked, or waiting for the user's answer, is left out until it is really under way.
 */
export function useTasks() {
  const [tasks, setTasks] = useState<TaskInfo[]>([])
  useEffect(
    () =>
      api.onTasks((all) => {
        const next = all.filter((t) => t.state !== 'preparing')
        // The same list again (only something left out has changed) keeps its identity: the whole window reads it.
        setTasks((prev) => (prev.length === next.length && prev.every((t, i) => t.id === next[i].id && t.state === next[i].state) ? prev : next))
      }),
    [],
  )
  return tasks
}

/** Elapsed time as a Chinese template with its values, so each language can word it. */
function elapsed(ms: number): { text: string; vars: Record<string, number> } {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? { text: '{s} 秒', vars: { s } } : { text: '{m} 分 {s} 秒', vars: { m: Math.floor(s / 60), s: s % 60 } }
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
  const t = useTx()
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
  const name = (t: TaskInfo) => repos.find((r) => r.id === t.repo)?.name ?? (t.op === 'clone' ? '新仓库' : '本应用')
  const queued = tasks.filter((t) => t.state === 'queued').length
  const label = queued
    ? t('后台任务 {count} 个，{queued} 个排队中', { count: tasks.length, queued })
    : t('后台任务 {count} 个', { count: tasks.length })
  return (
    <>
      <button className="task-center" popoverTarget={id} hidden={!background.length} aria-label={label} {...tip(t('正在进行和排队中的 Git 任务'))}>
        <IconTasks />
        <span className="num">{tasks.length}</span>
        {!!queued && (
          <small>
            <T vars={{ count: queued }}>{'排队 {count}'}</T>
          </small>
        )}
      </button>
      <div ref={list} id={id} popover="auto" className="task-list float" data-pop role="dialog" aria-label={t('后台任务')}>
        <FloatGlass />
        <header>
          <strong>
            <T>后台任务</T>
          </strong>
          <small>
            <T>同时最多 4 个网络操作，其余排队</T>
          </small>
        </header>
        {tasks.map((task) => {
          const time = elapsed(now - task.started)
          return (
            <div key={task.id} className="task-row" data-state={task.state} data-current={task.repo === current || undefined}>
              <span className="task-dot" aria-hidden="true" />
              <span className="task-repo" {...tip(repos.find((r) => r.id === task.repo)?.path)}>
                <T>{name(task)}</T>
              </span>
              <span className="task-op">
                <T>{opName(task.op)}</T>
              </span>
              <small className="task-time">
                {task.state === 'queued' ? <T>排队中</T> : <T vars={time.vars}>{time.text}</T>}
              </small>
              <button
                {...tip(t('取消此任务'))}
                aria-label={t('取消 {name} 的 {op}', { name: name(task), op: opName(task.op) })}
                onClick={() => api.cancelTask(task.id).catch((e) => onError(errorText(e)))}
              >
                <IconClose />
              </button>
            </div>
          )
        })}
        {!tasks.length && (
          <div className="task-none">
            <NoTasksArt />
            <T>没有进行中的任务</T>
          </div>
        )}
      </div>
    </>
  )
}
