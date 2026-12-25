import { type RefObject, useEffect, useState } from 'react'
import { IconArrowUp } from '@/icons'
import { T } from '@/lib/i18n'
import { scrollBehavior } from '@/motion/timing'
import { Button } from '@/ui/Button'

/** Back to the newest commit, offered once a screenful has gone by. The last child of the scrolling list. */
export function ToTop({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const [shown, show] = useState(false)
  useEffect(() => {
    const el = scroller.current!
    const look = () => show(el.scrollTop > el.clientHeight)
    el.addEventListener('scroll', look, { passive: true })
    look()
    return () => el.removeEventListener('scroll', look)
  }, [scroller])
  return (
    <div className="hx-to-top" data-shown={shown || undefined}>
      <Button
        icon={IconArrowUp}
        onClick={() => {
          const el = scroller.current!
          el.scrollTo({ top: 0, behavior: scrollBehavior() })
          // The button goes at the top: the keyboard carries on in the list.
          el.focus({ preventScroll: true })
        }}
      >
        <T>回到顶部</T>
      </Button>
    </div>
  )
}
