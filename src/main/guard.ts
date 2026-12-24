import type { TaskInfo } from '../shared/ipc'

export function verifySource(main: boolean, actual: string, expected: string) {
  if (!main || !expected || actual !== expected) throw Error('IPC 来源不可信')
}

/** What a task is, for the task list. Reads pass nothing and stay out of the list. */
export type TaskMeta = {
  op: string
  network?: boolean
  /** The task may ask the user before it does anything: it is 'preparing' until it says it is working. */
  asks?: boolean
}
/** Says whether a task is doing its work (true) or checking and asking first (false). */
export type Working = (on: boolean) => void

type Job = { controller: AbortController; info?: TaskInfo }

/**
 * Git tasks across repositories. Writes to one repository never overlap; writes to different
 * repositories run side by side. Worktrees of one repository share refs and objects, so their
 * writes share a lock (the common Git directory): a write to one waits while another worktree
 * of the same repository writes. Network tasks (fetch, pull, push, clone) wait in a queue so
 * that no more than `networkLimit` talk to remotes at once; a queued task can be cancelled
 * before it starts.
 */
export class Tasks {
  private writes = new Set<string>()
  private held = new Set<string>()
  private lockWaiters = new Map<string, (() => void)[]>()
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
  private enter(info: TaskInfo | undefined, state: TaskInfo['state']) {
    if (!info || info.state === state) return
    info.state = state
    this.changed()
  }
  /** Waits for a free network slot; rejects if the signal aborts first. */
  private slot(signal: AbortSignal, onWait: () => void) {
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
      onWait()
    })
  }
  /** Waits until no other write holds `lock`; rejects if the signal aborts first. */
  private async acquire(lock: string, signal: AbortSignal) {
    while (this.held.has(lock)) {
      signal.throwIfAborted()
      await new Promise<void>((resolve, reject) => {
        const list = this.lockWaiters.get(lock) ?? []
        const wake = () => {
          signal.removeEventListener('abort', stop)
          resolve()
        }
        const stop = () => {
          const rest = (this.lockWaiters.get(lock) ?? []).filter((w) => w !== wake)
          if (rest.length) this.lockWaiters.set(lock, rest)
          else this.lockWaiters.delete(lock)
          reject(new Error('操作已取消'))
        }
        list.push(wake)
        this.lockWaiters.set(lock, list)
        signal.addEventListener('abort', stop, { once: true })
      })
    }
    this.held.add(lock)
  }
  private unlock(lock: string) {
    this.held.delete(lock)
    const list = this.lockWaiters.get(lock)
    const next = list?.shift()
    if (!list?.length) this.lockWaiters.delete(lock)
    next?.()
  }
  private release() {
    this.network--
    this.waiting.shift()?.()
  }
  /**
   * Runs `fn` as a task of repository `id`. A write holds `lock` (the repository by default) for
   * its whole run; another write of the same repository fails at once, while a write of another
   * repository sharing the lock waits its turn.
   */
  async run<T>(id: string, write: boolean, fn: (signal: AbortSignal, working: Working) => Promise<T>, meta?: TaskMeta, lock = id) {
    if (write && this.writes.has(id)) throw Error('仓库已有写操作，请稍后重试')
    if (write) this.writes.add(id)
    const controller = new AbortController()
    const job: Job = { controller }
    /** Where the task goes once nothing makes it wait. */
    const ready = meta?.asks ? 'preparing' : 'running'
    if (meta)
      job.info = {
        id: ++this.serial,
        repo: id,
        op: meta.op,
        state: write && this.held.has(lock) ? 'queued' : ready,
        started: Date.now(),
      }
    const jobs = this.jobs.get(id) ?? new Set()
    jobs.add(job)
    this.jobs.set(id, jobs)
    if (job.info) this.changed()
    let slot = false,
      locked = false
    try {
      if (write) {
        await this.acquire(lock, controller.signal)
        locked = true
        if (!meta?.network) this.enter(job.info, ready)
      }
      if (meta?.network) {
        // 'queued' only when it really waits: the page would otherwise start showing it, then take that back.
        await this.slot(controller.signal, () => this.enter(job.info, 'queued'))
        slot = true
        this.enter(job.info, ready)
      }
      return await fn(controller.signal, (on) => this.enter(job.info, on ? 'running' : 'preparing'))
    } finally {
      if (slot) this.release()
      if (locked) this.unlock(lock)
      jobs.delete(job)
      if (!jobs.size) this.jobs.delete(id)
      if (write) this.writes.delete(id)
      if (job.info) this.changed()
    }
  }
}
