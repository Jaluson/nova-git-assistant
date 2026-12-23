import { useTx } from '@/lib/i18n'
import './Switch.css'

/** On/off switch (role=switch). The state is read from the thumb position as well as the colour. */
export function Switch({
  label,
  checked,
  onChange,
  disabled,
  describedBy,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  describedBy?: string
}) {
  const t = useTx()
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-label={t(label)}
      aria-checked={checked}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  )
}
