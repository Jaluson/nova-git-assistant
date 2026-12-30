import { useRef } from 'react'
import { IconBranch, IconChevronDown, IconPaneLeftClose, IconPaneLeftOpen, IconRefresh, IconStash } from '@/icons'
import type { Prefs, Repo, Status } from '@shared/ipc'
import type { BatchOp } from '@shared/batch'
import { totals } from '@shared/workspaces'
import { T, useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import { Button, IconButton } from '@/ui/Button'
import type { Form } from '@/ui/Dialog'
import { Glass } from '@/ui/Glass'
import { menuFrom, type Popup } from '@/ui/Menu'
import { Rolling } from '@/ui/Rolling'
import { Segmented } from '@/ui/Segmented'
import type { View } from '@/git/context'
import { useBranchName } from './hooks/useBranchName'
import type { GitWrite } from './hooks/useGitWrite'
import type { WorkspaceActions } from './hooks/useWorkspaceActions'
import { ProgressLine } from './StatusBar'
import { SyncButton, WorkspaceSync } from './SyncButton'

type Props = {
  menu: (p: Popup) => void
  id: string
  status?: Status
  /** Label of what holds the repository, or '': its commands are disabled. */
  busy: string
  /** Label of what is under way and may animate, or ''. */
  working: string
  /** Whose progress the line shows: the open repository, or '' while cloning. */
  progressKey: string
  /** The open view; none while the overview or a comparison is in its place. */
  view?: View
  setView: (view: View) => void
  prefs?: Prefs
  save: (prefs: Partial<Prefs>) => void
  /** The repositories of the workspace on screen, which the actions run in. */
  repos: Repo[]
  workspace: string
  actions: WorkspaceActions
  /** What is under way in each repository. */
  active: Record<string, string>
  /** Fetch, Pull or Push in all of them. */
  syncAll: (op: BatchOp) => void
  pullHint: string
  write: GitWrite['write']
  prompt: (f: Form) => void
  refresh: () => void
  /** The page is about no one repository: the bar folds away. */
  bare: boolean
}

/** What is done with the workspace: its branch, syncing it; beside them, the views of the open repository. */
export function Toolbar(props: Props) {
  const { id, status, busy, working, view, setView, prefs, save, pullHint, write, prompt, menu, repos, actions } = props
  const t = useTx()
  const branchButton = useRef<HTMLButtonElement>(null)
  const sum = totals(repos, (rid) => actions.summaries[rid])
  /** The branch they are all on; else that they differ. Only that and "no commit yet" are words to translate. */
  const mixed = sum.branches.length > 1
  const shared = mixed ? '多个分支' : (sum.branches[0] ?? status?.branch)
  const branch = mixed ? t('多个分支') : shared || t('未提交')
  const name = useBranchName(branchButton, props.workspace, status && shared)
  /** The view has a list beside its detail, which can be folded away. */
  const foldable =
    (view === 'changes' && !!(status?.changes.length || status?.operation)) ||
    (view === 'history' && prefs?.historyLayout !== 'bottom')
  const unstashable = busy ? '有操作正在进行' : (actions.alone ? status?.changes.length : sum.changes) ? '' : '工作区没有改动'
  return (
    <div className="bar" role="toolbar" aria-label={t('工作空间工具栏')} data-glass="thin" data-bare={props.bare || undefined}>
      <Glass />
      {status && (
        <>
          <Button
            ref={branchButton}
            variant="ghost"
            className="branch"
            data-mark="branch"
            icon={IconBranch}
            aria-label={t('当前分支 {name}，切换分支', { name: branch })}
            aria-haspopup="menu"
            hint={branch}
            onClick={(e) => void actions.branchMenu(e.currentTarget)}
          >
            <span>{name === '多个分支' || !name ? <T>{name || '未提交'}</T> : name}</span>
            <IconChevronDown />
          </Button>
          <Segmented
            label="视图"
            value={view ?? ('' as View)}
            onChange={setView}
            options={[
              [
                'changes',
                <>
                  <T>工作区</T>
                  {!!status.changes.length && (
                    <span className="badge">
                      <Rolling key={id} value={status.changes.length} />
                    </span>
                  )}
                </>,
                t('工作区 ({keys})', { keys: keyLabel('changes') }),
              ],
              ['history', <T>历史</T>, t('历史 ({keys})', { keys: keyLabel('history') })],
              ['insights', <T>概况</T>, t('概况 ({keys})', { keys: keyLabel('insights') })],
            ]}
          />
          {/* Always here, so that it can draw away and come back as the views change. */}
          <IconButton
            className="view-tool"
            icon={prefs?.middle ? IconPaneLeftClose : IconPaneLeftOpen}
            label={prefs?.middle ? t('折叠列表') : t('展开列表')}
            data-folded={!foldable || undefined}
            inert={!foldable}
            onClick={() => save({ middle: prefs?.middle ? 0 : 360 })}
          />
        </>
      )}
      <div className="spacer" />
      <div className="tray">
        {/* Also without a status: reading it again is the way on when reading it failed. */}
        <IconButton icon={IconRefresh} label={t('刷新')} shortcut={keyLabel('refresh')} onClick={props.refresh} />
        {status && (
          <IconButton
            icon={IconStash}
            label={unstashable ? t('{name}（{reason}）', { name: '储藏更改', reason: unstashable }) : t('储藏更改')}
            aria-haspopup="menu"
            aria-disabled={!!unstashable || undefined}
            onClick={(e) => {
              if (unstashable) return
              menu(
                menuFrom(
                  e,
                  [
                    ['储藏已跟踪的更改…', () => actions.stash(false)],
                    ['储藏全部（含未跟踪）…', () => actions.stash(true)],
                  ],
                  t('储藏更改'),
                ),
              )
            }}
          />
        )}
      </div>
      {status &&
        (actions.alone ? (
          <SyncButton {...{ id, status, busy, working, pullHint, write, prompt, menu }} />
        ) : (
          <WorkspaceSync key={props.workspace} {...{ repos, menu }} ahead={sum.ahead} behind={sum.behind} active={props.active} run={props.syncAll} />
        ))}
      <ProgressLine busy={!!working} id={props.progressKey} />
    </div>
  )
}
