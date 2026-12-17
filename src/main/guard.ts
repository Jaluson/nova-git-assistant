export function verifySource(main: boolean, actual: string, expected: string) {
  if (!main || !expected || actual !== expected) throw Error('IPC 来源不可信')
}
export class Tasks {
  private writes = new Set<string>()
  private jobs = new Map<string, Set<AbortController>>()
  cancel(id?: string) {
    for (const [key, jobs] of this.jobs)
      if (id === undefined || key === id) for (const job of jobs) job.abort()
  }
  get writing() {
    return this.writes.size > 0
  }
  async run<T>(id: string, write: boolean, fn: (signal: AbortSignal) => Promise<T>) {
    if (write && this.writes.has(id)) throw Error('仓库已有写操作，请稍后重试')
    if (write) this.writes.add(id)
    const job = new AbortController()
    const jobs = this.jobs.get(id) ?? new Set()
    jobs.add(job)
    this.jobs.set(id, jobs)
    try {
      return await fn(job.signal)
    } finally {
      jobs.delete(job)
      if (!jobs.size) this.jobs.delete(id)
      if (write) this.writes.delete(id)
    }
  }
}
