import { useRef } from 'react'
import { IconBranch, IconChevronDown, IconPaneLeftOpen } from '@/icons'
import type { Prefs, Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { keyLabel } from '@/lib/shortcuts'
import { Button, IconButton } from '@/ui/Button'
import type { Form } from '@/ui/Dialog'
import { Glass } from '@/ui/Glass'
import { triggerRect } from '@/motion/morph'
import { lbl } from '@/ui/label'
import { grouped, menuAt, type Options } from '@/ui/Menu'
import { Segmented } from '@/ui/Segmented'
import type { View } from '@/git/context'
import { stashPrompt } from '@/git/prompts/stash'
import { useBranchName } from './hooks/useBranchName'
import type { GitWrite } from './hooks/useGitWrite'
import { ProgressLine } from './StatusBar'
import { SyncButton } from './SyncButton'
import { WindowTools, type WindowToolsProps } from './WindowTools'

type Props = WindowToolsProps & {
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
  branchMenu: (s: Status) => Options
  pullHint: string
  write: GitWrite['write']
  prompt: (f: Form) => void
  refresh: () => void
  /** The page is about no one repository: the bar folds away and the title bar holds its tools. */
  bare: boolean
}

/** What is done with the open repository: its branch, its views, syncing it. All that is needed less often is in one menu. */
export function Toolbar(props: Props) {
  const { id, status, busy, working, view, setView, prefs, save, branchMenu, pullHint, write, prompt, menu, show } = props
  const t = useTx()
  const branch = status?.branch || t('未提交')
  const branchButton = useRef<HTMLButtonElement>(null)
  const name = useBranchName(branchButton, id, status?.branch)
  /** The view has a list beside its detail, which can be folded away. */
  const foldable =
    (view === 'changes' && !!(status?.changes.length || status?.operation)) ||
    (view === 'history' && prefs?.historyLayout !== 'bottom')
  const unstashable = busy ? '有操作正在进行' : status?.changes.length ? '' : '工作区没有改动'
  const stash: Options = !status
    ? []
    : unstashable
      ? [[lbl('{name}（{reason}）', { name: '储藏更改', reason: unstashable }), () => {}, 'muted']]
      : [
          [
            '储藏更改',
            [
              ['储藏已跟踪的更改…', () => stashPrompt(prompt, write, false)],
              ['储藏全部（含未跟踪）…', () => stashPrompt(prompt, write, true)],
            ],
          ],
        ]
  const more = grouped(
    [['刷新', props.refresh], ...stash],
    foldable && prefs?.middle ? [['折叠列表', () => save({ middle: 0 })]] : [],
  )
  return (
    <div className="bar" role="toolbar" aria-label={t('仓库工具栏')} data-glass="thin" data-bare={props.bare || undefined}>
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
            onClick={(e) => {
              // Starts 6px outside the button, so the entries' icons and names (6px padding + 10px) line up with the button's (10px).
              // The menu is the control grown: it opens around the control, and its head is the control as it was.
              const at = menuAt(e, branchMenu(status))
              // Where it was as it was pressed: just now it is still coming back from giving way.
              const box = triggerRect() ?? e.currentTarget.getBoundingClientRect()
              menu({
                ...at,
                x: box.left - 6,
                y: box.top - 6,
                className: 'branch-menu',
                stretch: true,
                // The same markup and classes as the button itself, so it is drawn the same: icon, type and arrow.
                head: (
                  <Button variant="ghost" className="branch" icon={IconBranch} tabIndex={-1} aria-hidden="true">
                    <span>{status.branch || <T>未提交</T>}</span>
                    <IconChevronDown />
                  </Button>
                ),
              })
            }}
          >
            <span>{name || <T>未提交</T>}</span>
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
                  {!!status.changes.length && <span className="badge">{status.changes.length}</span>}
                </>,
                t('工作区 ({keys})', { keys: keyLabel('changes') }),
              ],
              ['history', <T>历史</T>, t('历史 ({keys})', { keys: keyLabel('history') })],
              ['insights', <T>概况</T>, t('概况 ({keys})', { keys: keyLabel('insights') })],
            ]}
          />
          {/* Folding is in the menu; the way back shows for as long as the list is away. */}
          {foldable && !prefs?.middle && (
            <IconButton className="view-tool" icon={IconPaneLeftOpen} label={t('展开列表')} onClick={() => save({ middle: 360 })} />
          )}
        </>
      )}
      <div className="spacer" />
      {status && <SyncButton {...{ id, status, busy, working, pullHint, write, prompt, menu }} />}
      <WindowTools show={show} openPalette={props.openPalette} menu={menu} more={more} />
      <ProgressLine busy={!!working} id={props.progressKey} />
    </div>
  )
}
