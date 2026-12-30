import { type KeyboardEvent, useRef, useState } from 'react'
import { IconChevronRight } from '@/icons'
import { dateText } from '@/lib/format'
import { useTx } from '@/lib/i18n'
import './Calendar.css'

const iso = (date: Date) => date.toLocaleDateString('sv')
const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }

/** A month of days to pick one from, in place of the browser's date field and its pop-up. Weeks start on Monday. */
export function Calendar({ max, selected, pick }: { max: string; selected?: string; pick: (date: string) => void }) {
  const t = useTx()
  const grid = useRef<HTMLDivElement>(null)
  const last = new Date((selected || max) + 'T00:00')
  const [month, setMonth] = useState(() => new Date(last.getFullYear(), last.getMonth(), 1))
  const step = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1))
  const lead = (month.getDay() + 6) % 7
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const days = Array.from({ length: count }, (_, i) => iso(new Date(month.getFullYear(), month.getMonth(), i + 1)))
  function move(e: KeyboardEvent) {
    const by = steps[e.key]
    const buttons = Array.from(grid.current!.querySelectorAll<HTMLButtonElement>('button'))
    const at = buttons.indexOf(e.target as HTMLButtonElement)
    if (!by || at < 0) return
    e.preventDefault()
    const to = buttons[at + by]
    if (to && !to.disabled) to.focus()
  }
  return (
    <div className="calendar">
      <header>
        <button type="button" aria-label={t('上一月')} data-back onClick={() => step(-1)}>
          <IconChevronRight aria-hidden="true" />
        </button>
        <strong aria-live="polite">{dateText(month, { year: 'numeric', month: 'long' })}</strong>
        <button type="button" aria-label={t('下一月')} disabled={days.at(-1)! >= max} onClick={() => step(1)}>
          <IconChevronRight aria-hidden="true" />
        </button>
      </header>
      <div ref={grid} className="calendar-days" onKeyDown={move}>
        {/* 2024-01-01 was a Monday. */}
        {[1, 2, 3, 4, 5, 6, 7].map((day) => (
          <span key={day} aria-hidden="true">
            {dateText(new Date(2024, 0, day), { weekday: 'narrow' })}
          </span>
        ))}
        {days.map((day, i) => (
          <button
            key={day}
            type="button"
            aria-label={day}
            aria-current={day === selected ? 'date' : undefined}
            disabled={day > max}
            style={i ? undefined : { gridColumnStart: lead + 1 }}
            onClick={() => pick(day)}
          >
            {i + 1}
          </button>
        ))}
      </div>
    </div>
  )
}
