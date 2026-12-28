// The commits the current branch does not have yet, in a block of their own above the history list.
import { useRef } from 'react'
import { T } from '@/lib/i18n'
import { fullTime } from '@/lib/format'
import { useFlip } from '@/motion/flip'
import { useHeld } from '@/motion/held'
import { useMorph } from '@/motion/morph'
import { Ago } from '@/ui/Ago'
import { Glide } from '@/ui/Glide'
import { Group } from '@/ui/Group'
import { tip } from '@/ui/Tooltip'
import { IgnoredTag } from '@/git/IgnoredTag'
import { useIgnored } from '@/git/ignoredMerge'
import { useRead } from '@/git/useRead'
import type { Commit } from '@shared/ipc'
import { type Shared, short } from './types'
import { commitActions } from './commitActions'

/** None of these commits is on the current branch, so the menu leaves out what rewrites it. */
const OFF_BRANCH = new Set<string>()

function Rows({
  commits,
  shared,
  selected,
  choose,
}: {
  commits: Commit[]
  shared: Shared
  selected?: string
  choose: (hash: string) => void
}) {
  const ignored = useIgnored(shared.id)
  const list = useRef<HTMLUListElement>(null)
  useFlip(list, { crumbles: true })
  return (
    <Glide chosen="[aria-pressed='true']">
      <ul ref={list}>
        {commits.map((c) => (
          <li key={c.hash}>
            <button
              type="button"
              className="hx-unmerged-row"
              data-testid="unmerged-row"
              data-hash={c.hash}
              data-ignored={ignored.has(c.hash) || undefined}
              aria-pressed={selected === c.hash}
              onClick={() => choose(c.hash)}
              onContextMenu={(e) => shared.context(e, commitActions({ ...shared, reach: OFF_BRANCH }, c))}
            >
              <span className="ws-clip">{c.subject || <T>（无标题）</T>}</span>
              <IgnoredTag marked={ignored.has(c.hash)} />
              <small className="ws-clip">{c.author}</small>
              <code>{short(c.hash)}</code>
              <small {...tip(fullTime(c.date))}>
                <Ago date={c.date} />
              </small>
            </button>
          </li>
        ))}
      </ul>
    </Glide>
  )
}

export function UnmergedSection({
  shared,
  hidden,
  selected,
  choose,
}: {
  shared: Shared
  /** Branches left out of the history, and so of this block. */
  hidden: string[]
  selected?: string
  choose: (hash: string) => void
}) {
  const morph = useMorph()
  const { data, message, failed, loading } = useRead(
    shared.id,
    shared.status,
    { op: 'unmergedCommits', ...(hidden.length && { hidden }) },
    'rows',
  )
  // The list read before stays up while the one for other hidden branches is read, instead of the block closing and
  // opening again.
  const { value } = useHeld({ data, error: failed ? message : null }, loading)
  const commits = value.data?.commits ?? []
  if (!commits.length && !value.error) return null
  return (
    <div ref={morph} className="hx-unmerged" data-own-keys data-testid="unmerged">
      {value.error ?? (
        <Group name="未合并提交" id="unmerged" count={commits.length} scroll folded>
          <Rows commits={commits} shared={shared} selected={selected} choose={choose} />
          {value.data?.more && (
            <small className="hx-unmerged-more">
              <T>只列出最近的 300 个提交</T>
            </small>
          )}
        </Group>
      )}
    </div>
  )
}
