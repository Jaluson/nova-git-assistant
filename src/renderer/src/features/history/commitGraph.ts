import type { Commit } from '@shared/ipc'

/** The part of a commit the graph needs. `refs` is the `%D` decoration, used to name and color branches. */
export type GraphInput = Pick<Commit, 'hash' | 'parents' | 'graphParents' | 'graphHead'> & { refs?: string }

/** One row of a graph layout. */
export type GraphRow = {
  /** Lane of the commit's node. */
  lane: number
  /** A line arrives from above in the commit's lane. */
  incoming: boolean
  /** Other lanes passing the row. */
  through: number[]
  /** Lanes the lines to the parents end in at the bottom of the row. */
  targets: number[]
  /** A parent exists but is not in the list (filtered or not loaded yet). */
  external: boolean
  /** Color index (0-5) per lane, valid for every lane used in this row; same branch, same color. */
  colors: number[]
}

/** What the list shows at one position: a commit (index into the commit list) or a folded run of commits. */
export type LayoutItem = { kind: 'commit'; index: number } | { kind: 'fold'; from: number; to: number; count: number }
export type GraphLayout = {
  rows: GraphRow[]
  width: number
  /** Color index of each lane per row (`colors[row][lane]`), the same arrays as `rows[i].colors`. */
  colors: number[][]
  /** Rows to draw, in order; without folding, one commit item per commit. `to` of a fold is inclusive. */
  items: LayoutItem[]
}

export const HEAD_KEY = '\u0000head'
const LANE_COLORS = 6

function hash32(text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/** Color index of a branch key: the checked-out branch always takes the accent lane (0), others hash into 1-5. */
export function colorOf(key: string) {
  return key === HEAD_KEY ? 0 : 1 + (hash32(key) % (LANE_COLORS - 1))
}

/** The branch a decorated commit names: the checked-out branch, else the first branch ref (remote prefix stripped). */
export function branchName(refs: string | undefined): string | undefined {
  if (!refs) return undefined
  let other: string | undefined
  let head = false
  for (const part of refs.split(', ')) {
    const text = part.trim()
    if (text === 'HEAD' || text.startsWith('HEAD -> ')) head = true
    else if (text && !text.startsWith('tag: ') && other === undefined) other = text.replace(/^(?:origin|upstream)\//, '')
  }
  return head ? HEAD_KEY : other
}

// Each occupied lane waits for one parent. Reuse holes without moving other branches.
// A lane carries a branch key (its tip's branch name, else the hash of the commit that opened it), and
// the color comes from that key alone, so colors do not depend on lane numbers, paging or refreshes.
export function commitGraph(commits: GraphInput[]) {
  const positions = new Map(commits.map(({ hash }, i) => [hash, i]))
  const lanes: (string | undefined)[] = []
  const keys: string[] = []
  const laneColors: number[] = []
  const named = (index: number) => (commits[index].graphHead ? HEAD_KEY : branchName(commits[index].refs))
  /** Branch of the last line that stopped short of its parent (a search result, say); none yet at the top. */
  let broken: string | undefined
  function reserve(hash: string, key: string) {
    const hole = lanes.indexOf(undefined)
    const lane = hole < 0 ? lanes.length : hole
    lanes[lane] = hash
    keys[lane] = key
    laneColors[lane] = colorOf(keys[lane])
    return lane
  }
  const rows = commits.map(({ hash, parents: real, graphParents: parents = real }, index): GraphRow => {
    const incoming = lanes.indexOf(hash)
    // A row nothing leads to, and no ref names, goes on in the color of the line that broke off above it.
    const lane = incoming < 0 ? reserve(hash, named(index) ?? broken ?? (index ? hash : HEAD_KEY)) : incoming
    lanes[lane] = undefined
    const through: number[] = []
    for (let i = 0; i < lanes.length; i++) if (lanes[i]) through.push(i)
    let external = false
    const targets: number[] = []
    for (const parent of parents.length > 1 ? new Set(parents) : parents) {
      // Filtering and pagination can hide a parent. Never connect to a guessed row.
      const position = positions.get(parent) ?? -1
      if (position <= index) {
        external = true
        continue
      }
      let target = lanes.indexOf(parent)
      if (target < 0) {
        if (targets.length === 0) {
          lanes[lane] = parent
          target = lane
        } else target = reserve(parent, named(position) ?? parent)
      }
      targets.push(target)
    }
    if (external && !targets.length) broken = keys[lane]
    return { lane, incoming: incoming >= 0, through, targets, external, colors: laneColors.slice(0, lanes.length) }
  })
  return { rows, width: lanes.length }
}

/** Shortest run of plain commits that folds into one row. */
export const FOLD_MIN = 4

/**
 * The layout of `commits`. With `collapse`, runs of FOLD_MIN or more commits that sit on one lane with
 * nothing else going on (one parent in the list, no ref, so not HEAD either, no branch joining or leaving)
 * become one fold item; a run whose first index is in `unfold` stays open.
 */
export function layoutGraph(commits: GraphInput[], collapse = false, unfold?: ReadonlySet<number>): GraphLayout {
  const { rows, width } = commitGraph(commits)
  const items: LayoutItem[] = []
  const plain = (i: number) => {
    const row = rows[i]
    return row.incoming && !row.external && row.targets.length === 1 && row.targets[0] === row.lane && !commits[i].refs
  }
  let i = 0
  while (i < commits.length) {
    let end = i
    // Consecutive plain rows on one lane are consecutive ancestors, and the lanes passing them do not change.
    if (collapse && plain(i)) while (end + 1 < commits.length && plain(end + 1) && rows[end + 1].lane === rows[i].lane) end++
    const run = end - i + 1 >= FOLD_MIN
    if (run && !unfold?.has(i)) items.push({ kind: 'fold', from: i, to: end, count: end - i + 1 })
    // An open run is listed commit by commit and skipped as a whole, so its tail is not folded again.
    else for (let k = i; k <= (run ? end : i); k++) items.push({ kind: 'commit', index: k })
    i = end + 1
  }
  return { rows, width, colors: rows.map((r) => r.colors), items }
}

const TRIVIAL: GraphRow = { lane: 0, incoming: false, through: [], targets: [], external: true, colors: [0] }

/**
 * A stand-in layout for `list` while the real one is still being computed: rows of the previous layout whose
 * commit is unchanged, bare nodes for the rest. Never empty and cheap (no lane search).
 */
export function placeholderLayout(list: { hash: string }[], previous?: { list: { hash: string }[]; layout: GraphLayout }): GraphLayout {
  const rows = list.map((c, i) => (previous && previous.list[i]?.hash === c.hash ? previous.layout.rows[i] : TRIVIAL))
  return {
    rows,
    width: Math.max(previous?.layout.width ?? 0, 1),
    colors: rows.map((r) => r.colors),
    items: list.map((_, index) => ({ kind: 'commit' as const, index })),
  }
}
