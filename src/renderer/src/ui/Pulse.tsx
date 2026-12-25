import type { CSSProperties } from 'react'

/** Commits are told apart on a log scale up to this many: 1 and 5 differ by more than 50 and 55. */
const BUSIEST = 60

/**
 * One heartbeat at the end of a branch's row: the more commits lately, the quicker the light runs through it; with none,
 * a flat line. Decoration, drawn by styles/ambient.css.
 */
export function Pulse({ commits = 0 }: { commits?: number }) {
  const rate = Math.min(1, Math.log1p(commits) / Math.log1p(BUSIEST))
  const style = { '--beat-time': `${(4.2 - 2.4 * rate).toFixed(2)}s` }
  return (
    <i className="pulse" aria-hidden="true" data-rest={!commits || undefined} style={style as CSSProperties}>
      <i />
    </i>
  )
}
