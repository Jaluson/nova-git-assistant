import { useLayoutEffect, useRef } from 'react'
import { EASE, MOTION, reducedMotion } from '@/motion/timing'
import './Rolling.css'

/** How far (of its height) a number comes from, and goes to. */
const FAR = 60

/**
 * A count that rolls when it changes: up for more, down for less. The one leaving is drawn by the stylesheet from
 * `data-was`, so the text of the element is only ever the number there is. Key it by what it counts, or a change of
 * repository would roll too.
 */
export function Rolling({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const last = useRef(value)
  useLayoutEffect(() => {
    const el = ref.current
    const was = last.current
    last.current = value
    if (!el || was === value || reducedMotion() || typeof el.animate !== 'function') return
    const way = value > was ? 1 : -1
    el.dataset.was = String(was)
    const options: KeyframeAnimationOptions = { duration: MOTION.base, easing: EASE }
    const gone = el.animate(
      [
        { translate: '0 0', opacity: 1 },
        { translate: `0 ${-way * FAR}%`, opacity: 0 },
      ],
      { ...options, fill: 'forwards', pseudoElement: '::before' },
    )
    const come = el.firstElementChild?.animate(
      [
        { translate: `0 ${way * FAR}%`, opacity: 0 },
        { translate: '0 0', opacity: 1 },
      ],
      options,
    )
    const done = () => {
      delete el.dataset.was
      gone.cancel()
    }
    void gone.finished.then(done, () => {})
    return () => {
      come?.cancel()
      done()
    }
  }, [value])
  return (
    <span className="rolling" ref={ref}>
      <span>{value}</span>
    </span>
  )
}
