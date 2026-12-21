/** The commits reachable from `head` through the loaded ones, `head` included. */
export function reachable(list: readonly { hash: string; parents: string[] }[], head?: string): Set<string> {
  const byHash = new Map(list.map((c) => [c.hash, c]))
  const seen = new Set<string>()
  const todo = head ? [head] : []
  for (let hash = todo.pop(); hash; hash = todo.pop()) {
    if (seen.has(hash)) continue
    seen.add(hash)
    for (const parent of byHash.get(hash)?.parents ?? []) todo.push(parent)
  }
  return seen
}
