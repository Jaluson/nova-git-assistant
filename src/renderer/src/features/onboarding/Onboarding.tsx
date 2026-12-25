import { useEffect, useRef, useState } from 'react'
import { IconCheck, IconChevronRight, IconClose } from '@/icons'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { usePersisted } from '@/lib/persist'
import { tip } from '@/ui/Tooltip'

/** Three-step first-use guide; each step ticks itself off from the repository's real state. */
export function Onboarding({ status, staged }: { status: Status; staged: number }) {
  const t = useTx()
  const [shown, show] = usePersisted('onboarding', true)
  const [open, setOpen] = useState<boolean>()
  const header = useRef<HTMLElement>(null)
  // Git reports the literal '(initial)' instead of an object ID on an unborn branch.
  const committed = !!status.head && status.head !== '(initial)'
  /** Someone who opens a repository with commits is past these steps; the guide is then only there once it was opened. */
  const [fresh] = useState(!committed)
  useEffect(() => {
    const again = () => {
      show(true)
      setOpen(true)
      requestAnimationFrame(() => header.current?.scrollIntoView({ block: 'nearest' }))
    }
    addEventListener('nova:onboarding', again)
    return () => removeEventListener('nova:onboarding', again)
  }, [show])
  if (!shown || (!fresh && open === undefined)) return null
  const steps = [
    { done: true, title: '打开仓库', text: '顶部每个标签是一个打开的仓库。' },
    {
      done: staged > 0 || committed,
      title: '暂存更改',
      text: '单击查看差异，双击或点“+”暂存。也可以按行、按块暂存。',
    },
    { done: committed, title: '提交', text: '填写摘要，按 Ctrl+Enter 提交。' },
  ]
  const next = steps.findIndex((s) => !s.done)
  const expanded = open ?? !committed
  return (
    <section
      className="onboard"
      aria-label={t('新手引导')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.stopPropagation()
        show(false)
      }}
    >
      <header ref={header}>
        <button aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
          <IconChevronRight />{/* Turns to point down when open: see .onboard header button[aria-expanded]. */}
          <T>三步开始</T>
          {next === -1 && (
            <small>
              <IconCheck />
              <T>已完成</T>
            </small>
          )}
        </button>
        <button {...tip(t('不再显示'))} aria-label={t('关闭新手引导')} onClick={() => show(false)}>
          <IconClose />
        </button>
      </header>
      <div className="onboard-fold" data-open={expanded || undefined} inert={!expanded ? true : undefined}>
        <div className="onboard-clip">
          <ol>
            {steps.map((s, i) => (
              <li key={s.title} data-done={s.done || undefined} data-next={i === next || undefined}>
                <span className="onboard-mark" aria-hidden="true">
                  {s.done ? <IconCheck /> : i + 1}
                </span>
                <div>
                  <strong>
                    <T>{s.title}</T>
                  </strong>
                  <small>
                    <T>{s.text}</T>
                  </small>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
