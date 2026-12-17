import type { Commit } from '../../shared/ipc'

// Each occupied lane waits for one parent. Reuse holes without moving other branches.
export function commitGraph(commits: Pick<Commit, 'hash' | 'parents'>[]) {
  const positions = new Map(commits.map(({ hash }, i) => [hash, i]))
  const lanes: (string | undefined)[] = []
  function reserve(hash: string) {
    const hole = lanes.indexOf(undefined)
    const lane = hole < 0 ? lanes.length : hole
    lanes[lane] = hash
    return lane
  }
  const rows = commits.map(({ hash, parents }, index) => {
    const incoming = lanes.indexOf(hash)
    const lane = incoming < 0 ? reserve(hash) : incoming
    lanes[lane] = undefined
    const through = lanes.flatMap((value, i) => (value ? [i] : []))
    let external = false
    const targets: number[] = []
    for (const parent of new Set(parents)) {
      // Filtering and pagination can hide a parent. Never connect to a guessed row.
      if ((positions.get(parent) ?? -1) <= index) {
        external = true
        continue
      }
      let target = lanes.indexOf(parent)
      if (target < 0) {
        if (targets.length === 0) {
          lanes[lane] = parent
          target = lane
        } else target = reserve(parent)
      }
      targets.push(target)
    }
    return { lane, incoming: incoming >= 0, through, targets, external }
  })
  return { rows, width: lanes.length }
}
