import { useState } from 'react'

/**
 * Keeps something turning until it has come all the way round, however soon the work behind it ended. Put `turning`
 * on the element that starts the animation and the handler on it or around it.
 */
export function useFullTurn(running: boolean) {
  const [turning, setTurning] = useState(running)
  if (running && !turning) setTurning(true)
  return { turning, onAnimationIteration: () => !running && setTurning(false) }
}
