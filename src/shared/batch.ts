import type { Command, Repo, Summary } from './ipc'

export type BatchOp = 'fetch' | 'pull' | 'push'
/** What one repository will do in a batch: the command to run, or why it is left out. */
export type Step = { repo: Repo; command?: Command; skip?: string; detail?: string }

/**
 * Plans a batch Fetch, Pull or Push from each repository's last summary. Nothing here is
 * destructive: Pull only fast-forwards and refuses tracked changes, Push only sends a branch
 * that tracks an upstream and is ahead of it. Repositories that cannot take part say why.
 */
export function planBatch(
  op: BatchOp,
  repos: readonly Repo[],
  summaries: Readonly<Record<string, Summary | undefined>>,
  missing: readonly string[] = [],
  busy: Readonly<Record<string, string>> = {},
  /** Push also sends a branch that has no upstream yet; the main process asks about each. */
  publish = false,
): Step[] {
  return repos.map((repo): Step => {
    const s = summaries[repo.id]
    if (missing.includes(repo.id)) return { repo, skip: '目录已移动或删除' }
    if (busy[repo.id]) return { repo, skip: '正在执行其他操作' }
    if (!s) return { repo, skip: '状态未读取' }
    if (!s.remote) return { repo, skip: '没有远程仓库' }
    if (op === 'fetch') return { repo, command: { op, remote: s.remote } }
    if (s.detached) return { repo, skip: '处于分离 HEAD' }
    if (!s.upstream) {
      if (op === 'push' && publish && s.head) return { repo, command: { op, remote: s.remote } }
      return { repo, skip: '当前分支没有上游' }
    }
    if (s.conflicts) return { repo, skip: '有未解决的冲突' }
    if (op === 'pull') {
      if (s.tracked) return { repo, skip: '有未提交的已跟踪更改' }
      return { repo, command: { op, remote: s.remote }, detail: `${s.branch} ← ${s.upstream}` }
    }
    if (!s.ahead) return { repo, skip: '没有需要推送的提交' }
    return {
      repo,
      command: { op, remote: s.remote },
      detail: `${s.branch} → ${s.upstream}（${s.ahead} 个提交${s.behind ? `，落后 ${s.behind}` : ''}）`,
    }
  })
}

export type Filter = 'all' | 'star' | 'changes' | 'ahead' | 'behind' | 'problem'
/** Which overview filter a repository passes. */
export function passes(filter: Filter, repo: Repo, s: Summary | undefined, failed: boolean, missing: boolean) {
  switch (filter) {
    case 'all':
      return true
    case 'star':
      return repo.star
    case 'changes':
      return !!s?.changes
    case 'ahead':
      return !!s?.ahead
    case 'behind':
      return !!s?.behind
    case 'problem':
      return missing || failed || !!s?.conflicts
  }
}

/** Groups in use, sorted by name, for pickers and section headers. */
export function groupNames(repos: readonly Repo[]): string[] {
  return [...new Set(repos.map((r) => r.group).filter((g): g is string => !!g))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  )
}

/** Runs `fn` over `items` with at most `limit` running at once; results keep input order. */
export async function pool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}
