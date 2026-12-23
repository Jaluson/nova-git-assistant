import { splitPath } from '@/lib/format'
import { tip } from '@/ui/Tooltip'

/** File name in bold followed by its directory in a muted tone. */
export function PathLabel({ path, oldPath, bare }: { path: string; oldPath?: string; bare?: boolean }) {
  const [dir, name] = splitPath(path)
  return (
    <span className="ws-path" {...tip(oldPath ? `${oldPath} → ${path}` : path)}>
      <span className="ws-name">{name}</span>
      {oldPath && <span className="ws-dir">← {oldPath}</span>}
      {dir && !bare && <span className="ws-dir">{dir.slice(0, -1)}</span>}
    </span>
  )
}
