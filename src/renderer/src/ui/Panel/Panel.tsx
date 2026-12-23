import type { ComponentPropsWithRef } from 'react'
import { Glass } from '@/ui/Glass'
import './Panel.css'

/** One sheet of glass. `thin` for bars and the sidebar, `thick` for whatever is read. Panels are never put in panels. */
export function Panel({ surface = 'thick', className, children, ...rest }: ComponentPropsWithRef<'section'> & { surface?: 'thin' | 'thick' }) {
  return (
    <section {...rest} className={['ui-panel', className].filter(Boolean).join(' ')} data-glass={surface}>
      <Glass />
      {children}
    </section>
  )
}
