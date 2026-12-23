import { T, useTx } from '@/lib/i18n'

export function Stat({ added, removed }: { added: number; removed: number }) {
  const t = useTx()
  if (added < 0)
    return (
      <span className="stat muted">
        <T>二进制</T>
      </span>
    )
  return (
    <span className="stat" aria-label={t('新增 {added} 行，删除 {removed} 行', { added, removed })}>
      <span className="add">+{added}</span>
      <span className="del">−{removed}</span>
    </span>
  )
}

/** Proportional green/red bar for a change size. */
export function StatBar({ added, removed }: { added: number; removed: number }) {
  const total = added + removed
  if (total <= 0) return null
  const blocks = 5
  const green = Math.round((added / total) * blocks)
  return (
    <span className="statbar" aria-hidden="true">
      {Array.from({ length: blocks }, (_, i) => (
        <i key={i} data-kind={i < green ? 'add' : 'del'} />
      ))}
    </span>
  )
}
