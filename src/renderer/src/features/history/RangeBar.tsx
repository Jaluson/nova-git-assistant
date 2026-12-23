// Owner: R4. The "A … B" bar on top of a comparison: the two ends, swap, and compare with the working tree.
import { IconClose, IconRepo, IconSwap } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { tip } from '@/ui/Tooltip'
import { short } from './types'

export function RangeBar({
  from,
  to,
  swap,
  toggleWork,
  canWork,
  close,
}: {
  from: string
  /** A commit or 'work' (the working tree). */
  to: string
  /** Absent when the ends can't be swapped (the working tree has no place at the start). */
  swap?: () => void
  /** Switches the right end between the other commit and the working tree. */
  toggleWork?: () => void
  /** The right end can be set to the working tree (or back). */
  canWork: boolean
  close: () => void
}) {
  const t = useTx()
  const work = to === 'work'
  return (
    <div className="hx-detail-range" data-testid="range-bar" role="group" aria-label={t('比较范围')}>
      <code className="hx-detail-end" {...tip(from)}>
        {short(from)}
      </code>
      <span className="hx-detail-dots" aria-hidden="true">
        …
      </span>
      {work ? (
        <span className="hx-detail-end" data-work>
          <IconRepo aria-hidden="true" />
          <T>工作区</T>
        </span>
      ) : (
        <code className="hx-detail-end" {...tip(to)}>
          {short(to)}
        </code>
      )}
      <span className="hx-detail-grow" />
      <button
        {...tip(work ? t('工作区不能放在起点，无法交换') : t('交换比较方向'))}
        aria-label={t('交换比较方向')}
        disabled={!swap || work}
        onClick={swap}
      >
        <IconSwap aria-hidden="true" />
      </button>
      {canWork && (
        <button
          className="hx-detail-textbtn"
          aria-pressed={work}
          {...tip(work ? t('改为与另一个提交比较') : t('与当前工作区比较'))}
          onClick={toggleWork}
        >
          <IconRepo aria-hidden="true" />
          <T>与工作区</T>
        </button>
      )}
      <button {...tip(t('关闭比较'))} aria-label={t('关闭比较')} onClick={close}>
        <IconClose aria-hidden="true" />
      </button>
    </div>
  )
}
