/** English for the Chinese texts of one area, keyed by the Chinese text exactly as written in the code (see i18n-en.ts). */
export const safety: Record<string, string> = {
  '未能写入操作记录：{note}': 'The operation could not be written to the operation log: {note}',
  '有进行中的合并、变基或拣选，请先完成或中止后再撤销': 'A merge, rebase or cherry-pick is in progress. Finish or abort it before undoing.',
  '这条记录中的分支名无效': 'This entry contains an invalid branch name',
  '之后又有改动：分支 {name} 已不在这次操作后的位置': 'Changed since: branch {name} is no longer where this operation left it',
  '之后又有改动：当前检出的分支或提交已变化': 'Changed since: the checked-out branch or commit is different now',
  '分支 {name} 正在其他工作树中检出，请到那个工作树撤销': 'Branch {name} is checked out in another worktree. Undo it from that worktree.',
  '分支 {name} 已不存在，无法切回': 'Branch {name} no longer exists, so it cannot be switched back to',
  '分支 {name} 上有已推送到远程的提交，不能撤销': 'Branch {name} has commits that were pushed to a remote, so this cannot be undone',
  '工作区有未提交的已跟踪文件更改，请先提交或储藏后再撤销': 'Tracked files have uncommitted changes. Commit or stash them before undoing.',
  '上次提交已推送到远程，不能修改': 'The last commit is already on a remote and cannot be amended',
  '无效的记录编号': 'Invalid log entry id',
  '分支已恢复，但没能恢复它的上游设置，请重新设置上游。': 'The branch is back, but its upstream setting could not be restored. Set the upstream again.',
  '找不到这条操作记录，可能已被清理': 'This log entry was not found; it may have been cleaned up',
  '已撤销：{op}': 'Undone: {op}',
  已清空操作记录: 'Operation log cleared',
  '不是快进：远程分支上有这个提交之外的提交，请先拉取': 'Not a fast-forward: the remote branch has commits this one lacks. Pull first.',
}
