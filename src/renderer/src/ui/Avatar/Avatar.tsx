import type { CSSProperties } from 'react'
import { avatarHue, initials } from '@/lib/format'
import './Avatar.css'

/** Initials on a colour of their own: round for a person, a tile for a repository. */
export function Avatar({ name, small, tile }: { name: string; small?: boolean; tile?: boolean }) {
  return (
    <span
      className={'avatar' + (small ? ' small' : '') + (tile ? ' tile' : '')}
      style={{ '--hue': avatarHue(name) } as CSSProperties}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}
