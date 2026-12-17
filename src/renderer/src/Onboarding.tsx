import { useEffect } from 'react'
import { Check, X } from 'lucide-react'
import type { Status } from '../../shared/ipc'
import { usePersisted } from './persist'

/** Three-step first-use guide; each step ticks itself off from the repository's real state. */
export function Onboarding({ status, staged }: { status: Status; staged: number }) {
  const [shown, show] = usePersisted('onboarding', true)
  useEffect(() => {
    const again = () => show(true)
    addEventListener('nova:onboarding', again)
    return () => removeEventListener('nova:onboarding', again)
  }, [show])
  if (!shown) return null
  const steps = [
    { done: true, title: '打开仓库', text: '当前仓库已就绪，随时可从左上角切换。' },
    {
      done: staged > 0 || !!status.head,
      title: '暂存更改',
      text: '单击文件查看差异，双击或点“+”暂存；也可在差异里按行、按块暂存。',
    },
    { done: !!status.head, title: '提交', text: '填写摘要，按 Ctrl+Enter 提交。提交后可在提示中撤销。' },
  ]
  const next = steps.findIndex((s) => !s.done)
  return (
    <section className="onboard" aria-label="新手引导">
      <header>
        <strong>三步开始</strong>
        <button title="不再显示" aria-label="关闭新手引导" onClick={() => show(false)}>
          <X />
        </button>
      </header>
      <ol>
        {steps.map((s, i) => (
          <li key={s.title} data-done={s.done || undefined} data-next={i === next || undefined}>
            <span className="onboard-mark" aria-hidden="true">
              {s.done ? <Check /> : i + 1}
            </span>
            <div>
              <strong>{s.title}</strong>
              <small>{s.text}</small>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
