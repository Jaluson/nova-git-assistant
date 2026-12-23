import type { CSSProperties } from 'react'
import { avatarHue, initials } from '@/lib/format'
import './Avatar.css'

export function Avatar({ name, small }: { name: string; small?: boolean }) {
  return (
    <span
      className={'avatar' + (small ? ' small' : '')}
      style={{ '--hue': avatarHue(name) } as CSSProperties}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}
