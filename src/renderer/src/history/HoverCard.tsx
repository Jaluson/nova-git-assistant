// Owner: R3. The card shown when the pointer rests on a commit row.
import type { Commit } from '../../../shared/ipc'
import type { Shared } from './types'

/** Card for `commit`, placed next to `anchor` (the row's bounding box). Rendered by the list while hovering. */
export function HoverCard({ commit, anchor, shared }: { commit: Commit; anchor: DOMRect; shared: Shared }) {
  void commit
  void anchor
  void shared
  return null
}
