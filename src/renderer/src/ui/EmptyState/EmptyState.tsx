import type { ReactNode } from 'react'
import { ReadFailedArt } from '@/art'
import { T } from '@/lib/i18n'
import './EmptyState.css'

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
  autoFocus,
}: {
  icon?: ReactNode
  title?: ReactNode
  text?: ReactNode
  action?: ReactNode
  error?: boolean
  retry?: () => void
  /** The retry button takes the focus: for a failure that leaves nothing else to do. */
  autoFocus?: boolean
}) {
  return (
    <div className="ws-empty hx-state" data-error={error ? 'true' : undefined} role={error ? 'alert' : 'status'}>
      {icon ?? (error && <ReadFailedArt />)}
      {title && <strong>{title}</strong>}
      {text && <span>{text}</span>}
      {(retry || action) && (
        <div className="hx-state-actions">
          {retry && (
            <button type="button" className="secondary" autoFocus={autoFocus} onClick={retry}>
              <T>重试</T>
            </button>
          )}
          {action}
        </div>
      )}
    </div>
  )
}
