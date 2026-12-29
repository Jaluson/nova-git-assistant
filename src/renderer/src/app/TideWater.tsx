import { useEffect, useRef } from 'react'
import { startTide, type Tide } from '@/motion/tide'

/** The water in the sync button (motion/tide.ts). */
export function TideWater({ op, count, running }: Tide) {
  const sheet = useRef<HTMLCanvasElement>(null)
  const now = useRef<Tide>({ op, count, running })
  const tide = useRef<ReturnType<typeof startTide>>(undefined)
  useEffect(() => {
    tide.current = startTide(sheet.current!, () => now.current)
    return () => tide.current?.stop()
  }, [])
  useEffect(() => {
    now.current = { op, count, running }
    tide.current?.wake()
  }, [op, count, running])
  return <canvas ref={sheet} className="tide" aria-hidden="true" />
}
