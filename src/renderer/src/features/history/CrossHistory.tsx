import { useEffect, useRef, useState } from 'react'
import type { Command, Commit } from '@shared/ipc'
import { looksLikeHash } from '@/git/filters'
import { ipcError } from '@/git/useTagRemotes'
import { T, useTx } from '@/lib/i18n'
import { Ago } from '@/ui/Ago'
import { short } from './types'

type Query = Extract<Command, { op: 'history' }>
/** What one repository has answered so far. `hit` is the commit the query names by its hash. */
type Part = { commits: Commit[]; more: boolean; hit?: Commit; error?: string }
type Repo = { id: string; name: string }

const PAGE = 50

async function read(repo: string, command: Query, before?: Part): Promise<Part> {
  try {
    if (command.refs) {
      // Branches are asked for by name: a repository searches those it has, and one with none of them has no result.
      const { branches } = await window.nova.run(repo, { op: 'refs', cached: true })
      const refs = command.refs.filter((name) => branches.some((b) => b.name === name))
      if (!refs.length) return { commits: [], more: false }
      command = { ...command, refs }
    }
    const next = await window.nova.run(repo, { ...command, skip: before?.commits.length ?? 0 })
    const hit =
      before || !looksLikeHash(command.query)
        ? before?.hit
        : await window.nova.run(repo, { op: 'commitInfo', rev: command.query }).then(
            // A word that is also a branch or tag name answers with that ref's commit, which is not what was typed.
            (c) => (c.hash.startsWith(command.query.toLowerCase()) ? c : undefined),
            () => undefined,
          )
    return { commits: [...(before?.commits ?? []), ...next], more: next.length === PAGE, hit }
  } catch (e) {
    return { commits: before?.commits ?? [], more: false, hit: before?.hit, error: ipcError(e) }
  }
}

/**
 * The same search in several repositories, as one list by date. A repository with further pages holds back what is older
 * than the last of its loaded commits, so nothing is listed ahead of a newer commit not read yet.
 */
export function CrossHistory({
  repos,
  command,
  moved,
  open,
}: {
  repos: Repo[]
  command: Query
  /** Changes when the refs of the repository on screen do, to search again. */
  moved: string
  open: (repo: string, hash: string) => void
}) {
  const t = useTx()
  const key = JSON.stringify([repos.map((r) => r.id), command, moved])
  const latest = useRef(key)
  latest.current = key
  const [found, setFound] = useState<{ key: string; parts: Record<string, Part> }>()
  const [reading, setReading] = useState(false)
  useEffect(() => {
    // Shown again after being set aside, it keeps the pages it had.
    if (found?.key === key) return setReading(false)
    let live = true
    setReading(true)
    void Promise.all(repos.map(async (r) => [r.id, await read(r.id, command)] as const)).then((parts) => {
      if (!live) return
      setFound({ key, parts: Object.fromEntries(parts) })
      setReading(false)
    })
    return () => void (live = false)
  }, [key])
  const parts = found?.parts ?? {}
  // By the day committed, as Git lists them here and as the date range counts.
  const time = (c: Commit) => Date.parse(c.committerDate)
  const frontier = Math.max(...Object.values(parts).map((p) => (p.more ? Math.min(...p.commits.map(time)) : -Infinity)), -Infinity)
  const rows = repos
    .flatMap((repo) => {
      const part = parts[repo.id]
      if (!part) return []
      const listed = part.commits.filter((c) => time(c) >= frontier && c.hash !== part.hit?.hash)
      return [...(part.hit ? [part.hit] : []), ...listed].map((commit) => ({ repo, commit }))
    })
    .sort((a, b) => time(b.commit) - time(a.commit))
  const stale = found?.key !== key
  async function more() {
    setReading(true)
    const next = await Promise.all(
      Object.entries(parts).map(async ([id, part]) => [id, part.more ? await read(id, command, part) : part] as const),
    )
    // Another search may have started meanwhile; its results are not to be replaced.
    setFound((now) => (now?.key === key ? { key, parts: Object.fromEntries(next) } : now))
    if (latest.current === key) setReading(false)
  }
  return (
    <div className="hx-cross" aria-busy={reading || undefined}>
      {repos.map(
        (r) =>
          parts[r.id]?.error && (
            <div key={r.id} className="ws-note ws-error selectable" role="alert">
              <span>{t('{name}：{error}', { name: r.name, error: parts[r.id].error! })}</span>
            </div>
          ),
      )}
      <div data-list="">
        {rows.map(({ repo, commit }) => (
          <button key={repo.id + commit.hash} type="button" data-testid="cross-row" disabled={stale} onClick={() => open(repo.id, commit.hash)}>
            <span className="hx-cross-repo">{repo.name}</span>
            <span>{commit.subject}</span>
            <span className="hx-cross-faint">{commit.author}</span>
            <code className="hx-cross-faint">{short(commit.hash)}</code>
            <span className="hx-cross-faint">
              <Ago date={commit.committerDate} />
            </span>
          </button>
        ))}
      </div>
      {reading ? (
        <div className="ws-end">
          <span>
            <T>正在搜索…</T>
          </span>
        </div>
      ) : Object.values(parts).some((p) => p.more) ? (
        <button type="button" className="ws-more" onClick={() => void more()}>
          <T>加载更多提交</T>
        </button>
      ) : rows.length ? (
        <div className="ws-end">
          <span>
            <T vars={{ count: rows.length }}>{'已显示全部 {count} 个提交'}</T>
          </span>
        </div>
      ) : (
        <div className="ws-empty">
          <strong>
            <T>没有匹配的提交</T>
          </strong>
        </div>
      )}
    </div>
  )
}
