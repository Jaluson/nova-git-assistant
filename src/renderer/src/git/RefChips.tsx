import type { MouseEvent } from 'react'
import { IconCloud, IconTag } from '@/icons'
import type { Ref } from '@/lib/format'
import { useTx } from '@/lib/i18n'
import { MiddleText } from '@/ui/MiddleText'
import { tip } from '@/ui/Tooltip'

/**
 * Ref labels. "HEAD -> branch" becomes one HEAD-marked chip. With `limit`, extra refs fold
 * into a "+N" chip whose tooltip lists them.
 */
const chipRank: Record<string, number> = { head: 0, local: 1, tag: 2, remote: 3 }
export function RefChips({
  refs,
  limit,
  onTag,
}: {
  refs: Ref[]
  limit?: number
  /** Makes each tag chip a button that opens this (the tag's actions). */
  onTag?: (name: string, e: MouseEvent<HTMLElement>) => void
}) {
  const t = useTx()
  const chips: { kind: string; name: string; title: string }[] = []
  for (let i = 0; i < refs.length; i++) {
    const r = refs[i]
    if (r.kind === 'head' && refs[i + 1]?.kind === 'local') {
      const branch = refs[++i].name
      chips.push({ kind: 'head', name: branch, title: t('HEAD → {branch}（当前分支）', { branch }) })
    } else chips.push({ kind: r.kind, name: r.name, title: r.kind === 'head' ? t('HEAD（分离）') : r.name })
  }
  // Where room is short, a tag (a mark someone put there on purpose) outranks the remote copies of a branch.
  // The sort is stable, so refs of one kind keep Git's order.
  if (limit) chips.sort((a, b) => (chipRank[a.kind] ?? 4) - (chipRank[b.kind] ?? 4))
  const shown = limit && chips.length > limit + 1 ? chips.slice(0, limit) : chips
  const rest = chips.slice(shown.length)
  return (
    <>
      {shown.map((c) => {
        const chip = (
          <span key={c.kind + c.name} className="chip" data-kind={c.kind} {...tip(c.kind === 'tag' && onTag ? undefined : c.title)}>
            {c.kind === 'head' && c.name !== 'HEAD' && <b className="chip-head">HEAD</b>}
            {c.kind === 'remote' && <IconCloud className="chip-icon" aria-hidden="true" />}
            {c.kind === 'tag' && <IconTag className="chip-icon" aria-hidden="true" />}
            <MiddleText text={c.name} />
          </span>
        )
        return c.kind === 'tag' && onTag ? (
          <button
            key={c.kind + c.name}
            className="ws-chip-btn"
            {...tip(t('标签 {name}：复制、推送或删除', { name: c.name }))}
            aria-haspopup="menu"
            onClick={(e) => onTag(c.name, e)}
            onContextMenu={(e) => onTag(c.name, e)}
          >
            {chip}
          </button>
        ) : (
          chip
        )
      })}
      {!!rest.length && (
        <span className="chip chip-more" {...tip(rest.map((c) => c.name).join('\n'))}>
          +{rest.length}
        </span>
      )}
    </>
  )
}
