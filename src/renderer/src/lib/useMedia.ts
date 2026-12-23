import { useEffect, useState } from 'react'

/** Whether a media query matches; follows changes. */
export function useMedia(query: string): boolean {
  const [on, set] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const media = matchMedia(query)
    const look = () => set(media.matches)
    media.addEventListener('change', look)
    return () => media.removeEventListener('change', look)
  }, [query])
  return on
}
