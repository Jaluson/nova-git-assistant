import type { Command, Worktree } from '@shared/ipc'
import { grouped as groupedMenu, type Options } from '@/ui/Menu'
import { absolutePathError, leaf } from '@/git/prompts/worktree'
import { samePath, type SideTools } from './kit'

/**
 * Menu of one worktree. `rid` runs the commands in a repository other than the open one, and `reload` reads that
 * repository's tree again afterwards. `open` is absent for the worktree already open.
 */
export function worktreeMenu(
  { state, copy, write, manage, prompt }: SideTools,
  w: Worktree,
  o: { open?: () => void; rid?: string; reload?: () => void },
): Options {
  const entry = state.repos.find((r) => samePath(r.path, w.path))
  const view: Options = []
  const manageTree: Options = []
  const copies: Options = [['复制路径', () => copy(w.path)]]
  const remove: Options = []
  const run = (c: Command) => write(c, o.rid)
  // After a command changed a worktree's folder, its entry in the repository list no longer points at it.
  const settle = async (c: Command, forget = false) => {
    const r = await run(c)
    if (typeof r !== 'string') return
    if (forget && entry) manage({ op: 'forget', id: entry.id })
    o.reload?.()
  }
  if (o.open && !w.prunable && !w.bare) view.push(['打开', o.open])
  if (!w.prunable && !w.bare) view.push(['在资源管理器中显示', () => manage({ op: 'revealWorktree', id: o.rid ?? state.active, path: w.path })])
  if (w.branch) copies.push(['复制分支名', () => copy(w.branch)])
  const menu = () => groupedMenu(view, manageTree, copies, remove)
  if (w.main || w.bare) return menu()
  if (w.prunable) {
    manageTree.push([
      '重新定位…',
      () =>
        prompt({
          title: '重新定位工作树',
          hint: '这个工作树的文件夹找不到了。如果它被手动移到了别处，填写新的完整路径，Git 会重新连上它。',
          fields: [{ label: '新位置', validate: absolutePathError }],
          initial: [w.path],
          confirm: '重新定位',
          submit: ([path]) => void settle({ op: 'worktreeRepair', path: path.trim() }),
        }),
    ])
    manageTree.push(['清理已删除的工作树记录', () => void settle({ op: 'worktreePrune' })])
    return menu()
  }
  if (w.locked) manageTree.push(['解除锁定', () => void settle({ op: 'worktreeUnlock', path: w.path })])
  else
    manageTree.push([
      '锁定…',
      () =>
        prompt({
          title: '锁定工作树',
          vars: { name: leaf(w.path) },
          hint: '锁定后 {name} 不会被清理或删除，适合放在移动硬盘等有时不在的位置上。',
          fields: [{ label: '原因', optional: true }],
          confirm: '锁定',
          submit: ([reason]) => void settle({ op: 'worktreeLock', path: w.path, ...(reason.trim() && { reason: reason.trim() }) }),
        }),
    ])
  if (!w.current && !w.locked) {
    manageTree.push([
      '移动…',
      () =>
        prompt({
          title: '移动工作树',
          vars: { name: leaf(w.path) },
          hint: '把 {name} 的文件夹移到新位置：一个不存在或空的文件夹，放在仓库目录之外。',
          fields: [{ label: '新位置', validate: absolutePathError }],
          initial: [w.path],
          confirm: '移动',
          submit: ([to]) => void settle({ op: 'worktreeMove', path: w.path, to: to.trim() }, true),
        }),
    ])
    // Its folder is gone afterwards, so its entry in the repository list goes too.
    remove.push(['删除工作树…', () => void settle({ op: 'worktreeRemove', path: w.path }, true), 'danger'])
  }
  return menu()
}
