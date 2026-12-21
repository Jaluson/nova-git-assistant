// Owner: R7. Loading, empty and error states shared by the history's panels.
import type { ReactNode } from 'react'
import { T } from '../i18n'
import '../styles/history-motion.css'

/** Placeholder rows while something loads; `rows` lines of the given height. Static under reduced motion. */
export function Skeleton({ rows = 6, height = 28 }: { rows?: number; height?: number }) {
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

/**
 * An empty or error state: icon, title, text and an optional next step. `error` makes it an alert; `retry` adds a
 * retry button (for errors, so one failed panel can try again without clearing the others); `action` is any other step.
 */
export function EmptyState({
  icon,
  title,
  text,
  action,
  error,
  retry,
}: {
  icon?: ReactNode
  title: ReactNode
  text?: ReactNode
  action?: ReactNode
  error?: boolean
  retry?: () => void
}) {
  return (
    <div className="ws-empty hx-state" data-error={error ? 'true' : undefined} role={error ? 'alert' : 'status'}>
      {icon}
      <strong>{title}</strong>
      {text && <span>{text}</span>}
      {(retry || action) && (
        <div className="hx-state-actions">
          {retry && (
            <button type="button" className="secondary" onClick={retry}>
              <T>重试</T>
            </button>
          )}
          {action}
        </div>
      )}
    </div>
  )
}
