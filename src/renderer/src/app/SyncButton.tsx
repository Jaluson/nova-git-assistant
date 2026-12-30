import type { MouseEvent, ReactNode } from 'react'
import { IconChevronDown, IconFetch, IconGlobe, IconPull, IconPush } from '@/icons'
import type { Repo, Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { Button, IconButton } from '@/ui/Button'
import type { Form } from '@/ui/Dialog'
import { menuFrom, type Option, type Popup } from '@/ui/Menu'
import { Rolling } from '@/ui/Rolling'
import { tip } from '@/ui/Tooltip'
import { remotePrompt } from '@/git/prompts/remote'
import type { GitWrite } from './hooks/useGitWrite'
import { SyncPercent } from './StatusBar'
import { TideWater } from './TideWater'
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
    <SyncFace
      // Another repository starts with its own water.
      waterKey={id}
      op={op}
      count={count}
      running={!!running}
      disabled={!!busy}
      hint={hint.filter(Boolean).join('\n')}
      progress={<SyncPercent id={id} />}
      onClick={main}
      choices={() => order.map((what): Option => (names.length > 1 ? [ops[what].label, choices(what)] : [ops[what].label, () => run(what, names[0]!)]))}
      menu={menu}
    />
  )
}

/** The button itself and, beside it, the menu of all three operations. */
function SyncFace({
  op,
  count,
  running,
  disabled,
  hint,
  progress,
  waterKey,
  onClick,
  choices,
  menu,
}: {
  op: SyncOp
  /** How many commits wait to go the way of `op`. */
  count: number
  running: boolean
  disabled: boolean
  hint: string
  /** Stands where the count does while the operation runs. */
  progress: ReactNode
  waterKey?: string
  onClick: (e: MouseEvent<HTMLElement>) => void
  choices: () => Option[]
  menu: (p: Popup) => void
}) {
  const t = useTx()
  const { label, icon: Icon } = ops[op]
  return (
    <div className="sync-group" data-mark="push" role="group" aria-label={t('远程同步')}>
      <button
        className="sync"
        data-op={op}
        data-running={running || undefined}
        disabled={disabled}
        aria-label={count ? t('{label}，{count} 个提交', { label: t(label), count }) : t(label)}
        {...tip(hint)}
        onClick={onClick}
      >
        <Icon />
        <span className="remote-label">
          <T>{label}</T>
        </span>
        {/* What waits to go this way stands in the button as water; a push fills it. */}
        <TideWater key={waterKey} op={op} count={count} running={running} />
        {running ? (
          progress
        ) : (
          !!count && (
            <span className="badge accent">
              <Rolling key={waterKey} value={count} />
            </span>
          )
        )}
      </button>
      <IconButton
        className="sync-more"
        icon={IconChevronDown}
        label={t('更多同步操作')}
        aria-haspopup="menu"
        disabled={disabled}
        onClick={(e) => menu(menuFrom(e, choices(), t('更多同步操作')))}
      />
    </div>
  )
}

/** The same button for a workspace of several repositories: what waits in any of them, and each operation in all. */
export function WorkspaceSync({
  repos,
  ahead,
  behind,
  active,
  run,
  menu,
}: {
  repos: Repo[]
  ahead: number
  behind: number
  /** What is under way in each repository. */
  active: Record<string, string>
  run: (op: SyncOp) => void
  menu: (p: Popup) => void
}) {
  const t = useTx()
  const running = order.find((op) => repos.some((r) => active[r.id] === ops[op].running))
  const due: SyncOp = behind ? 'pull' : ahead ? 'push' : 'fetch'
  const op = running ?? due
  const count = op === 'pull' ? behind : op === 'push' ? ahead : 0
  return (
    <SyncFace
      op={op}
      count={count}
      running={!!running}
      disabled={!!running}
      hint={t('在工作空间的 {count} 个仓库中执行', { count: repos.length })}
      progress={<span className="spinner" aria-hidden="true" />}
      onClick={() => run(op)}
      choices={() => order.map((what): Option => [ops[what].label, () => run(what)])}
      menu={menu}
    />
  )
}
