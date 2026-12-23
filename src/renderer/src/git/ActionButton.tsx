import { useTx } from '@/lib/i18n'
import { plainLabel } from '@/ui/label'
import { tip } from '@/ui/Tooltip'
import type { Action } from './context'

export function ActionButton({ action }: { action: Action }) {
  const t = useTx()
  const text = plainLabel(action.label, t)
  return (
    <button
      type="button"
      {...tip(text)}
      aria-label={text}
      className={action.danger ? 'ws-danger' : ''}
      disabled={action.disabled}
      onClick={action.run}
    >
      {action.icon}
    </button>
  )
}
