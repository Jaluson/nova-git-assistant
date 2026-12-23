import type { ComponentPropsWithRef } from 'react'
import type { Icon } from '@/icons'
import { tip } from '@/ui/Tooltip'
import './Button.css'

type Native = Omit<ComponentPropsWithRef<'button'>, 'title'>
export type ButtonProps = Native & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'small' | 'medium'
  icon?: Icon
  /** Work it started is still running: it says so and takes no second press, but keeps the focus. */
  busy?: boolean
  /** Why it cannot be used now. It stays reachable, so the reason can be read; pressing it does nothing. */
  disabledReason?: string
  hint?: string
}
/** A button with words on it. */
export function Button({ variant = 'secondary', size = 'medium', icon: Icon, busy, disabledReason, hint, className, onClick, children, ...rest }: ButtonProps) {
  const off = busy || !!disabledReason
  return (
    <button
      type="button"
      {...tip(disabledReason ?? hint)}
      {...rest}
      className={['ui-button', variant, className].filter(Boolean).join(' ')}
      data-size={size}
      data-busy={busy || undefined}
      aria-busy={busy || undefined}
      aria-disabled={off || undefined}
      onClick={(e) => (off ? e.preventDefault() : onClick?.(e))}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : Icon && <Icon />}
      {children}
    </button>
  )
}

export type IconButtonProps = Native & {
  icon: Icon
  /** What it does: its name for screen readers, and its hint. */
  label: string
  shortcut?: string
  /** For a button that stays on. */
  pressed?: boolean
  size?: 'small' | 'medium'
}
/** A button with only an icon on it. */
export function IconButton({ icon: Icon, label, shortcut, pressed, size = 'medium', className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      {...tip(label, { shortcut })}
      aria-label={label}
      aria-pressed={pressed}
      {...rest}
      className={['ui-icon-button', className].filter(Boolean).join(' ')}
      data-size={size}
    >
      <Icon />
    </button>
  )
}
