import { useEffect, useState } from 'react'

/** How long a surface stays up before the pointer can move into it; its ring fills over this time. */
export const OPEN_MS = 2000
/** How long an open surface waits for the pointer to get there, across whatever lies in between. */
export const REACH_MS = 300

/**
 * Says when what hovering shows may change. Until the surface is open it changes at once; an open one waits, so the
 * pointer can travel into it, and does not change at all while the pointer is in it.
 */
export function createReach() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let open = false
  let inside = false
  const stay = () => clearTimeout(timer)
  const closed = () => {
    open = false
    inside = false
  }
  return {
    isOpen: () => open,
    isInside: () => inside,
    opened: () => void (open = true),
    closed,
    enter: () => {
      inside = true
      stay()
    },
    leave: () => void (inside = false),
    /** The pointer is back on what the surface is about: nothing changes. */
    stay,
    /** The pointer is on something else now, so `change` what is shown. */
    move: (change: () => void) => {
      if (inside) return
      stay()
      if (!open) return change()
      timer = setTimeout(() => {
        open = false
        change()
      }, REACH_MS)
    },
    /** Closes without waiting: the caller takes the surface away itself. */
    reset: () => {
      stay()
      closed()
    },
  }
}
export type Reach = ReturnType<typeof createReach>

export function useReach(): Reach {
  const [reach] = useState(createReach)
  useEffect(() => reach.reset, [reach])
  return reach
}
