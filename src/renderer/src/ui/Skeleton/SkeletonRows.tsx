// Owner: R7. Loading, empty and error states shared by the history's panels.
import { T } from '@/lib/i18n'
import './Skeleton.css'

/** Placeholder rows while something loads; `rows` lines of the given height. Static under reduced motion. */
export function SkeletonRows({ rows = 6, height = 28 }: { rows?: number; height?: number }) {
  return (
    <div className="hx-skeleton" data-testid="skeleton" aria-busy="true" role="status">
      <span className="sr-only">
        <T>加载中</T>
      </span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="hx-skeleton-row" style={{ height }} aria-hidden="true" />
      ))}
    </div>
  )
}
