import type { ReactNode } from 'react'
import { T } from '@/lib/i18n'

/** A titled card of related rows within a section. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="settings-group">
      <h4>
        <T>{title}</T>
      </h4>
      <div className="settings-card">{children}</div>
    </div>
  )
}
