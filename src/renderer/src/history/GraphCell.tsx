// Owner: R2. The graph part of one history row, and of the gap a day heading makes in the lines.
import type { GraphRow } from '../commitGraph'
import { lane } from './types'
import '../styles/history-graph.css'

export type { GraphRow } from '../commitGraph'

/** The color index (0-5) of lane `l` in `row`; stable per branch. Rows without colors fall back to the lane number. */
export const laneColor = (row: GraphRow, l: number) => row.colors?.[l] ?? l % 6
/** The color index of the row's own commit; use it for `data-lc` and `--lc` so lane highlighting matches the lines. */
export const rowColor = (row: GraphRow) => laneColor(row, row.lane)

type Geometry = { x: (lane: number) => number; width: number; height: number }

/** A line from the node (x1, y1) to the bottom of the row at x2: an S curve that leaves and arrives vertically. */
function turn(x1: number, y1: number, x2: number, y2: number) {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`
  const k = (y2 - y1) * 0.62
  return `M${x1} ${y1}C${x1} ${y1 + k} ${x2} ${y2 - k} ${x2} ${y2}`
}

function Line({ row, l, d, dash }: { row: GraphRow; l: number; d: string; dash?: boolean }) {
  const c = laneColor(row, l)
  return <path d={d} stroke={lane(c)} data-lc={c} pathLength={dash ? undefined : 1} strokeDasharray={dash ? '2 4' : undefined} />
}

/**
 * The graph of one commit row: lines passing through, lines to its parents and its node.
 * Merge commits are hollow circles, HEAD is a filled circle with a glow. `wip` draws the uncommitted-changes
 * row instead (a dashed hollow circle in the lane of `row`, the HEAD row, joined to it with a dashed line);
 * `wipAbove` makes the HEAD row itself draw the dashed line that arrives from the WIP row.
 */
export function GraphCell({
  row,
  x,
  width,
  height,
  head,
  selected,
  merge,
  wip,
  wipAbove,
}: Geometry & {
  row: GraphRow
  head: boolean
  selected: boolean
  merge: boolean
  wip?: boolean
  wipAbove?: boolean
}) {
  const cx = x(row.lane)
  const mid = height / 2
  const own = lane(rowColor(row))
  if (wip) {
    return (
      <svg className="ws-graph hx-graph" aria-hidden="true" style={{ width }} height={height}>
        {row.through.map((l) => (
          <Line key={l} row={row} l={l} d={`M${x(l)} 0v${height}`} />
        ))}
        <path d={`M${cx} ${mid}V${height}`} stroke={own} data-lc={rowColor(row)} strokeDasharray="3 3" />
        <circle className="hx-graph-wip" cx={cx} cy={mid} r={4.5} fill="var(--surface)" stroke={own} strokeWidth={2} strokeDasharray="2.5 2.5" />
      </svg>
    )
  }
  return (
    <svg className="ws-graph hx-graph" aria-hidden="true" style={{ width }} height={height}>
      {row.through.map((l) => (
        <Line key={l} row={row} l={l} d={`M${x(l)} 0v${height}`} />
      ))}
      {row.incoming && <Line row={row} l={row.lane} d={`M${cx} 0V${mid}`} />}
      {wipAbove && <path d={`M${cx} 0V${mid}`} stroke={own} data-lc={rowColor(row)} strokeDasharray="3 3" />}
      {row.targets.map((l) => (
        <Line key={'p' + l} row={row} l={l} d={turn(cx, mid, x(l), height)} />
      ))}
      {row.external && <path d={`M${cx} ${mid}v${mid - 4}`} strokeDasharray="3 3" stroke={own} />}
      {head && <circle className="ws-halo hx-graph-glow" cx={cx} cy={mid} r={10.5} fill={own} stroke="none" />}
      {(head || selected) && <circle className="ws-halo" cx={cx} cy={mid} r={8} fill={own} stroke="none" />}
      {merge ? (
        <circle className="ws-node hx-graph-merge" cx={cx} cy={mid} r={4.5} fill="var(--surface)" stroke={own} strokeWidth={2} />
      ) : (
        <circle
          className="ws-node"
          cx={cx}
          cy={mid}
          r={head ? 5.5 : 4.5}
          fill={own}
          stroke="var(--surface)"
          strokeWidth={head ? 2 : 1.5}
        />
      )}
    </svg>
  )
}

/** The lines that pass a day heading between two rows. */
export function GraphGap({ row, x, width, height }: Geometry & { row: GraphRow }) {
  return (
    <svg className="ws-graph hx-graph" aria-hidden="true" style={{ width }} height={height}>
      {[...row.through, ...(row.incoming ? [row.lane] : [])].map((l) => (
        <Line key={l} row={row} l={l} d={`M${x(l)} 0v${height}`} />
      ))}
    </svg>
  )
}

/**
 * The graph part of a folded run of commits: `row` is the first commit of the run. The lanes passing it stay
 * solid, the run's own lane is dotted with a small break mark in the middle.
 */
export function GraphFoldCell({ row, x, width, height }: Geometry & { row: GraphRow }) {
  const cx = x(row.lane)
  const mid = height / 2
  const c = rowColor(row)
  return (
    <svg className="ws-graph hx-graph" aria-hidden="true" style={{ width }} height={height}>
      {row.through.map((l) => (
        <Line key={l} row={row} l={l} d={`M${x(l)} 0v${height}`} />
      ))}
      <Line row={row} l={row.lane} d={`M${cx} 0V${mid - 6}`} />
      <Line row={row} l={row.lane} d={`M${cx} ${mid + 6}V${height}`} />
      <g stroke={lane(c)} data-lc={c}>
        <path className="hx-graph-fold" d={`M${cx - 3} ${mid - 1.5}h6M${cx - 3} ${mid + 1.5}h6`} />
      </g>
    </svg>
  )
}
