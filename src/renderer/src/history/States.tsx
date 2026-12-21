// Owner: R7. Loading, empty and error states shared by the history's panels.
import type { ReactNode } from 'react'
import { T } from '../i18n'

/** Placeholder rows while something loads; `rows` lines of the given height. */
export function Skeleton({ rows = 6, height = 28 }: { rows?: number; height?: number }) {
  return (
    <div className="hx-skeleton" aria-busy="true" role="status">
      <span className="sr-only">
        <T>加载中</T>
      </span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="hx-skeleton-row" style={{ height }} />
      ))}
    </div>
  )
}

/** An empty or error state: icon, title, text and an optional next step. `error` makes it an alert. */
export function EmptyState({
  icon,
  title,
  text,
  action,
  error,
}: {
  icon?: ReactNode
  title: ReactNode
  text?: ReactNode
  action?: ReactNode
  error?: boolean
}) {
  return (
    <div className="ws-empty" role={error ? 'alert' : undefined}>
      {icon}
      <strong>{title}</strong>
      {text && <span>{text}</span>}
      {action}
    </div>
  )
}
