import type { Worktree } from '@shared/ipc'
import { IconCheck, IconFolderTree, IconLock } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { menuAt, type Options } from '@/ui/Menu'
import { MiddleText } from '@/ui/MiddleText'
import { tip } from '@/ui/Tooltip'
import { leaf } from '@/git/prompts/worktree'
import { RowMenu, type SideTools } from './kit'

/** One worktree of a repository. `current`: it is the one that is open. */
export function WorktreeRow({ w, current, items, open, popup }: { w: Worktree; current?: boolean; items: Options; open: () => void; popup: SideTools['popup'] }) {
  const t = useTx()
  const opens = !current && !w.prunable && !w.bare
  return (
    <div className={'tree' + (current ? ' chosen' : '')} data-merged={w.prunable ? true : undefined} onContextMenu={(e) => popup(menuAt(e, items))}>
      <button
        aria-current={current || undefined}
        {...tip(
          [
            w.path,
            w.main ? t('主工作树') : '',
            w.locked ? t('已锁定：{reason}', { reason: w.locked }) : '',
            w.prunable ? t('{reason}，可以清理', { reason: w.prunable }) : '',
            current ? t('当前打开的工作树') : opens ? t('双击打开') : '',
          ]
            .filter(Boolean)
            .join('\n'),
        )}
        onDoubleClick={() => opens && open()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && opens) {
            e.preventDefault()
            open()
          }
        }}
      >
        {current ? <IconCheck /> : <IconFolderTree />}
        <MiddleText text={leaf(w.path)} />
        <small className="wt-branch">{w.branch || (w.bare ? <T>裸仓库</T> : w.head.slice(0, 7))}</small>
        {w.locked && <IconLock className="wt-lock" aria-label={t('已锁定')} />}
        {w.prunable && (
          <small className="track" data-dir="gone">
            <T>已删除</T>
          </small>
        )}
      </button>
      <RowMenu title="工作树操作" label="{name} 工作树操作" name={leaf(w.path)} items={items} popup={popup} />
    </div>
  )
}
