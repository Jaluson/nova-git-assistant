import type { TaskInfo } from '../shared/ipc'

export function verifySource(main: boolean, actual: string, expected: string) {
  if (!main || !expected || actual !== expected) throw Error('IPC 来源不可信')
}

/** What a task is, for the task list. Reads pass nothing and stay out of the list. */
export type TaskMeta = { op: string; network?: boolean }

type Job = { controller: AbortController; info?: TaskInfo }

/**
 * Git tasks across repositories. Writes to one repository never overlap; writes to different
 * repositories run side by side. Network tasks (fetch, pull, push, clone) wait in a queue so
 * that no more than `networkLimit` talk to remotes at once; a queued task can be cancelled
 * before it starts.
 */
export class Tasks {
  private writes = new Set<string>()
  private jobs = new Map<string, Set<Job>>()
  private network = 0
  private waiting: (() => void)[] = []
  private serial = 0
  private listeners = new Set<(tasks: TaskInfo[]) => void>()
  constructor(private networkLimit = 4) {}
  cancel(id?: string) {
    for (const [key, jobs] of this.jobs)
      if (id === undefined || key === id) for (const job of jobs) job.controller.abort()
  }
  /** Cancels one listed task; false when it already ended. */
  cancelTask(task: number) {
    for (const jobs of this.jobs.values())
      for (const job of jobs)
        if (job.info?.id === task) {
          job.controller.abort()
          return true
        }
    return false
  }
  get writing() {
    return this.writes.size > 0
  }
  list(): TaskInfo[] {
    const all: TaskInfo[] = []
    for (const jobs of this.jobs.values()) for (const job of jobs) if (job.info) all.push({ ...job.info })
    return all.sort((a, b) => a.id - b.id)
  }
  /** Calls `fn` with the task list whenever it changes; returns the unsubscribe function. */
  subscribe(fn: (tasks: TaskInfo[]) => void) {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  private changed() {
    const list = this.list()
    for (const fn of this.listeners) fn(list)
  }
  /** Waits for a free network slot; rejects if the signal aborts first. */
  private slot(signal: AbortSignal) {
    signal.throwIfAborted()
    if (this.network < this.networkLimit) {
      this.network++
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener('abort', stop)
        this.network++
        resolve()
      }
      const stop = () => {
        this.waiting = this.waiting.filter((w) => w !== start)
        reject(new Error('操作已取消'))
      }
      this.waiting.push(start)
      signal.addEventListener('abort', stop, { once: true })
    })
  }
  private release() {
    this.network--
    this.waiting.shift()?.()
  }
  async run<T>(id: string, write: boolean, fn: (signal: AbortSignal) => Promise<T>, meta?: TaskMeta) {
    if (write && this.writes.has(id)) throw Error('仓库已有写操作，请稍后重试')
    if (write) this.writes.add(id)
    const controller = new AbortController()
    const job: Job = { controller }
    if (meta)
      job.info = {
        id: ++this.serial,
        repo: id,
        op: meta.op,
        state: meta.network ? 'queued' : 'running',
        started: Date.now(),
      }
    const jobs = this.jobs.get(id) ?? new Set()
    jobs.add(job)
    this.jobs.set(id, jobs)
    if (job.info) this.changed()
    let slot = false
    try {
      if (meta?.network) {
        await this.slot(controller.signal)
        slot = true
        if (job.info) {
          job.info.state = 'running'
          this.changed()
        }
      }
      return await fn(controller.signal)
    } finally {
      if (slot) this.release()
      jobs.delete(job)
      if (!jobs.size) this.jobs.delete(id)
      if (write) this.writes.delete(id)
      if (job.info) this.changed()
    }
  }
}
