/** A path as a literal pattern: Git reads *, ?, [ and \ as wildcards, and drops a space at the end of a line. */
const literal = (path: string) => path.replace(/[\\*?[]/g, '\\$&').replace(/ $/, '\\ ')

/** The rule for one file, for its extension everywhere, or for its folder. Undefined where there is none. */
export function ignoreRule(path: string, what: 'file' | 'extension' | 'folder'): string | undefined {
  if (what === 'file') return '/' + literal(path)
  const slash = path.lastIndexOf('/')
  if (what === 'folder') return slash > 0 ? '/' + literal(path.slice(0, slash)) + '/' : undefined
  // A leading dot starts a name such as .env; that is not an extension.
  const dot = path.lastIndexOf('.')
  return dot > slash + 1 && dot < path.length - 1 ? '*' + literal(path.slice(dot)) : undefined
}
