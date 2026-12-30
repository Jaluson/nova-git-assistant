// A popover panel that hangs under its button (the operation log, the ignore marks).
import { useEffect, useRef, useState } from 'react'

/** `toggled` is told when the panel opens or closes, before it is drawn again. */
export function useDropPanel(toggled?: (open: boolean) => void) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const told = useRef(toggled)
  told.current = toggled
  useEffect(() => {
    const el = panel.current!
    const toggle = (e: Event) => {
      const next = (e as ToggleEvent).newState === 'open'
      told.current?.(next)
      setOpen(next)
    }
    // The panel hangs under its button, right edges aligned.
    const place = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open') return
      const r = trigger.current!.getBoundingClientRect()
      el.style.top = r.bottom + 6 + 'px'
      el.style.right = Math.max(8, window.innerWidth - r.right) + 'px'
    }
    el.addEventListener('toggle', toggle)
    el.addEventListener('beforetoggle', place)
    return () => {
      el.removeEventListener('toggle', toggle)
      el.removeEventListener('beforetoggle', place)
      // The history was left with the panel open: it is closed when the history shows again.
      if (el.matches(':popover-open')) el.hidePopover()
      setOpen(false)
    }
  }, [])
  return { trigger, panel, open }
}
