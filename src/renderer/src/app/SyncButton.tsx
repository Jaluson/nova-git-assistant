import type { CSSProperties, MouseEvent } from 'react'
import { IconChevronDown, IconFetch, IconGlobe, IconPull, IconPush } from '@/icons'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { Button, IconButton } from '@/ui/Button'
import type { Form } from '@/ui/Dialog'
import { menuFrom, type Option, type Popup } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import { remotePrompt } from '@/git/prompts/remote'
import type { GitWrite } from './hooks/useGitWrite'
import { SyncPercent } from './StatusBar'
import { type SyncOp, syncPlan } from './syncPlan'

/** `running`: the label the command goes by while it is under way. */
const ops: Record<SyncOp, { label: string; running: string; icon: typeof IconFetch }> = {
  fetch: { label: '获取', running: 'Fetch', icon: IconFetch },
  pull: { label: '拉取', running: 'Pull', icon: IconPull },
  push: { label: '推送', running: 'Push', icon: IconPush },
}
const order: SyncOp[] = ['fetch', 'pull', 'push']

/** One button for syncing with the remotes: it offers what is due now, and the menu beside it has all three. */
export function SyncButton({
  id,
  status,
  busy,
  working,
  pullHint,
  write,
  prompt,
  menu,
}: {
  id: string
  status: Status
  /** Label of what holds the repository, or ''. */
  busy: string
  /** Label of what is under way and may animate, or ''. */
  working: string
  pullHint: string
  write: GitWrite['write']
  prompt: (f: Form) => void
  menu: (p: Popup) => void
}) {
  const t = useTx()
  const names = status.remotes.map((r) => r.name)
  if (!names.length)
    return (
      <Button variant="ghost" className="sync add-remote" icon={IconGlobe} disabled={!!busy} hint={t('尚未配置远程仓库：添加后即可获取、拉取、推送')} onClick={() => remotePrompt(prompt, write, [])}>
        <T>添加远程</T>
      </Button>
    )
  const plan = syncPlan(status)
  const running = order.find((op) => ops[op].running === working)
  const op = running ?? plan.op
  const { label, icon: Icon } = ops[op]
  const count = op === plan.op ? plan.count : 0
  const run = (what: SyncOp, remote: string) => void write({ op: what, remote })
  const choices = (what: SyncOp): Option[] => names.map((name): Option => [name, () => run(what, name)])
  const main = (e: MouseEvent<HTMLElement>) => (plan.remote ? run(plan.op, plan.remote) : menu(menuFrom(e, choices(plan.op), t(ops[plan.op].label))))
  const hints: Record<SyncOp, string> = {
    fetch: t('获取远程更新，不修改工作区'),
    pull: t(pullHint),
    push: status.upstream ? t('推送当前分支') : t('推送当前分支，并设置上游'),
  }
  const hint = [
    hints[op],
    plan.diverged && t('已与上游分叉：领先 {ahead}，落后 {behind}', { ahead: status.ahead, behind: status.behind }),
  ]
  return (
    <div className="sync-group" data-mark="push" role="group" aria-label={t('远程同步')}>
      <button
        className="sync"
        data-op={op}
        data-running={!!running || undefined}
        disabled={!!busy}
        aria-label={count ? t('{label}，{count} 个提交', { label: t(label), count }) : t(label)}
        {...tip(hint.filter(Boolean).join('\n'))}
        onClick={main}
      >
        <Icon />
        <span className="remote-label">
          <T>{label}</T>
        </span>
        {/* What waits to go this way stands in the button as water (styles/ambient.css). */}
        <span
          className="tide"
          aria-hidden="true"
          data-empty={!count || !!running || undefined}
          style={{ '--level': Math.min(28 + 4 * count, 60) + '%' } as CSSProperties}
        >
          <i />
          <i />
          <b />
          <b />
          <b />
        </span>
        {running ? <SyncPercent id={id} /> : !!count && <span className="badge accent">{count}</span>}
      </button>
      <IconButton
        className="sync-more"
        icon={IconChevronDown}
        label={t('更多同步操作')}
        aria-haspopup="menu"
        disabled={!!busy}
        onClick={(e) =>
          menu(
            menuFrom(
              e,
              order.map((what): Option => (names.length > 1 ? [ops[what].label, choices(what)] : [ops[what].label, () => run(what, names[0]!)])),
              t('更多同步操作'),
            ),
          )
        }
      />
    </div>
  )
}
