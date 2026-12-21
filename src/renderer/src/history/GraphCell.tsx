// Owner: R2. The graph part of one history row, and of the gap a day heading makes in the lines.
import type { commitGraph } from '../commitGraph'
import { lane } from './types'

/** One row of a graph layout. */
export type GraphRow = ReturnType<typeof commitGraph>['rows'][number]

/** The graph of one commit row: lines passing through, lines to its parents and its node. */
export function GraphCell({
  row,
  x,
  width,
  height,
  head,
  selected,
  merge,
}: {
  row: GraphRow
  /** Horizontal center of a lane. */
  x: (lane: number) => number
  width: number
  height: number
  head: boolean
  selected: boolean
  merge: boolean
}) {
  const cx = x(row.lane)
  const mid = height / 2
  return (
      <svg className="ws-graph" aria-hidden="true" style={{ width }} height={height}>
        {row.through.map((l) => (
          <path key={l} d={`M${x(l)} 0v${height}`} stroke={lane(l)} data-lc={l % 6} pathLength={1} />
        ))}
        {row.incoming && <path d={`M${cx} 0v${mid}`} stroke={lane(row.lane)} data-lc={row.lane % 6} pathLength={1} />}
        {row.targets.map((l) => (
          <path
            data-lc={l % 6}
            pathLength={1}
            key={'p' + l}
            d={l === row.lane ? `M${cx} ${mid}v${mid}` : `M${cx} ${mid}C${cx} ${height - 6} ${x(l)} ${mid + 6} ${x(l)} ${height}`}
            stroke={lane(l)}
          />
        ))}
        {row.external && <path d={`M${cx} ${mid}v${mid - 4}`} strokeDasharray="3 3" stroke={lane(row.lane)} />}
        {(head || selected) && (
          <circle className="ws-halo" cx={cx} cy={mid} r={9.5} fill={lane(row.lane)} stroke="none" />
        )}
        {merge ? (
          <rect
            x={cx - 4.5}
            y={mid - 4.5}
            width={9}
            height={9}
            rx={1.5}
            transform={`rotate(45 ${cx} ${mid})`}
            fill="var(--surface)"
            stroke={lane(row.lane)}
            strokeWidth={2}
          />
        ) : (
          <circle
            className="ws-node"
            cx={cx}
            cy={mid}
            r={head ? 5.5 : 4.5}
            fill={head ? 'var(--surface)' : lane(row.lane)}
            stroke={head ? lane(row.lane) : 'var(--surface)'}
            strokeWidth={head ? 3 : 1.5}
          />
        )}
      </svg>
  )
}

/** The lines that pass a day heading between two rows. */
export function GraphGap({ row, x, width, height }: { row: GraphRow; x: (lane: number) => number; width: number; height: number }) {
  return (
      <svg className="ws-graph" aria-hidden="true" style={{ width }} height={height}>
        {[...row.through, ...(row.incoming ? [row.lane] : [])].map((l) => (
          <path key={l} d={`M${x(l)} 0v${height}`} stroke={lane(l)} />
        ))}
      </svg>
  )
}
