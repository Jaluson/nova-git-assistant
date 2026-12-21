import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Status } from '../../shared/ipc'

/** What one remote answered about the tags: the object each has by name, or why it could not say. */
export type RemoteAnswer = { tags: Record<string, string> } | { error: string }
/** Where a tag stands on one remote: it has it, lacks it, or has another tag of that name. */
export type TagState = 'ok' | 'none' | 'diff'

export const tagState = (answer: { tags: Record<string, string> }, tag: { name: string; object: string }): TagState => {
  const there = answer.tags[tag.name]
  return there === undefined ? 'none' : there === tag.object ? 'ok' : 'diff'
}

/** The message of a failed `window.nova.run`, without Electron's "Error invoking remote method" wrapper. */
export const ipcError = (e: unknown) =>
  String(e).replace(/^.*?Error invoking remote method '[^']+': /, '').replace(/^Error: /, '')

/**
 * Whether the open repository's remotes have its tags. It talks to the remotes, so it only runs when asked
 * (`check`); the answers stay until the next check, until another repository opens, or until its tags or remotes
 * change (a tag made after the check has not been asked about). One check asks every remote about every tag, which
 * costs the same as asking about one: Git lists all the remote's tags either way.
 */
export function useTagRemotes(id: string, status?: Status) {
  const [state, setState] = useState<{ id: string; asked: string; answers: Record<string, RemoteAnswer> }>()
  const [checking, setChecking] = useState(false)
  const latest = useRef(0)
  // What a check asks and answers about: it lapses when this changes. Built once per status, not per render.
  const asked = useMemo(
    () => (status ? JSON.stringify([status.remotes.map((r) => r.name), status.tags.map((t) => [t.name, t.object])]) : ''),
    [status],
  )
  const current = useRef({ id, status, asked })
  current.current = { id, status, asked }
  // Another repository: a check still running for the old one must neither show nor keep this one "checking".
  useEffect(() => {
    latest.current++
    setChecking(false)
  }, [id])
  /** Asks every remote. Resolves with the answers, or undefined when a newer check, another repository or changed tags overtook this one. */
  const check = useCallback(async (): Promise<Record<string, RemoteAnswer> | undefined> => {
    const { id: repo, status: s, asked: question } = current.current
    if (!s) return undefined
    const mine = ++latest.current
    setChecking(true)
    const names = s.tags.map((t) => t.name)
    const entries = await Promise.all(
      s.remotes.map(async (r): Promise<[string, RemoteAnswer]> => {
        if (!names.length) return [r.name, { tags: {} }]
        try {
          const found = await window.nova.run(repo, { op: 'remoteTags', remote: r.name, names })
          return [r.name, { tags: Object.fromEntries(found.map((f) => [f.name, f.object])) }]
        } catch (e) {
          return [r.name, { error: ipcError(e) }]
        }
      }),
    )
    // Only the latest check may show.
    if (latest.current !== mine) return undefined
    const answers = Object.fromEntries(entries)
    setState({ id: repo, asked: question, answers })
    setChecking(false)
    return current.current.id === repo && current.current.asked === question ? answers : undefined
  }, [])
  const answers = state?.id === id && state.asked === asked ? state.answers : undefined
  const shown = useRef(answers)
  shown.current = answers
  /** Asks again, but only if there is an answer on show to bring up to date: a push or a remote delete calls it. */
  const recheck = useCallback(() => {
    if (shown.current) void check()
  }, [check])
  const unpushed = useMemo(() => (status ? unpushedTags(status, answers) : undefined), [status, answers])
  return { answers, unpushed, checking, check, recheck }
}
export type TagRemotes = ReturnType<typeof useTagRemotes>

/**
 * The tags that some remote lacks or has under another object, as far as the last check knows;
 * undefined before any check, and when no remote could answer (then nothing is known). A remote that could not
 * answer says nothing either way.
 */
export function unpushedTags(status: Status, answers: Record<string, RemoteAnswer> | undefined) {
  if (!answers) return undefined
  const known = Object.values(answers).filter((a): a is { tags: Record<string, string> } => 'tags' in a)
  if (!known.length) return undefined
  return new Set(status.tags.filter((t) => known.some((a) => tagState(a, t) !== 'ok')).map((t) => t.name))
}

/** What one remote knows about a tag, as the last check found it. */
export type RemoteTagState = { remote: string; state: TagState | 'error'; error?: string }
export function remoteStates(
  remotes: { name: string }[],
  answers: Record<string, RemoteAnswer> | undefined,
  tag: { name: string; object: string },
): RemoteTagState[] {
  if (!answers) return []
  return remotes.flatMap((r): RemoteTagState[] => {
    const answer = answers[r.name]
    if (!answer) return []
    return 'error' in answer ? [{ remote: r.name, state: 'error', error: answer.error }] : [{ remote: r.name, state: tagState(answer, tag) }]
  })
}
/** The line that says it, a key of the translation dictionary with a `{remote}` placeholder. */
export const remoteStateText: Record<RemoteTagState['state'], string> = {
  ok: '{remote} 已推送',
  none: '{remote} 未推送',
  diff: '{remote} 上有同名标签，但指向别处',
  error: '{remote} 检查失败',
}

/** One state for a tag across its remotes, the most worrying first: another tag there, missing there, unanswered, there. */
export function tagSync(states: RemoteTagState[]): RemoteTagState['state'] | undefined {
  for (const worst of ['diff', 'none', 'error', 'ok'] as const) if (states.some((r) => r.state === worst)) return worst
  return undefined
}
