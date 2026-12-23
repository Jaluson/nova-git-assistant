import { useTx } from '@/lib/i18n'
import './Skeleton.css'

/** Loading placeholder; becomes visible only if loading takes longer than 300 ms. */
export function Skeleton({ kind = 'text', lines = 5 }: { kind?: 'text' | 'rows' | 'code'; lines?: number }) {
  const t = useTx()
  return (
    <div className={'skeleton ' + kind} role="status" aria-label={t('加载中')}>
      {Array.from({ length: lines }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  )
}
