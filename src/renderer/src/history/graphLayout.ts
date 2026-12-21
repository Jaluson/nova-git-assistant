// Owner: R2. The graph layout the list draws: lanes per row, stable colors, folded runs.
import { useMemo } from 'react'
import type { Commit } from '../../../shared/ipc'
import { commitGraph } from '../commitGraph'
import type { DisplayPrefs } from './displayPrefs'

/** What the list shows at one position: a commit (index into the commit list) or a folded run of commits. */
export type LayoutItem = { kind: 'commit'; index: number } | { kind: 'fold'; from: number; to: number; count: number }
export type GraphLayout = ReturnType<typeof commitGraph> & {
  /** Color index of each lane per row, stable across pages and refreshes (same branch, same color). */
  colors?: number[]
  /** Rows to draw, in order; without folding, one commit item per commit. */
  items: LayoutItem[]
}

/** The layout of `list` for the display preferences; may be computed off the main thread. `unfold` opens folds. */
export function useGraphLayout(list: Commit[], display: Pick<DisplayPrefs, 'collapse'>, unfold?: ReadonlySet<number>): GraphLayout {
  void display
  void unfold
  return useMemo(() => {
    const graph = commitGraph(list)
    return { ...graph, items: list.map((_, index) => ({ kind: 'commit' as const, index })) }
  }, [list])
}
