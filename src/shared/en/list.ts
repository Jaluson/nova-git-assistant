/** English for the Chinese texts of one area, keyed by the Chinese text exactly as written in the code (see i18n-en.ts). */
export const list: Record<string, string> = {
  '{count} 个未提交更改': '{count} uncommitted changes',
  '以下已推送，不可改写': 'Pushed below, cannot be rewritten',
  '… {count} 个提交': '… {count} commits',
  '展开 {count} 个折叠的提交': 'Expand {count} folded commits',
  '已勾选': 'Selected',
  '忽略合并': 'Skip merge',
  '取消忽略合并': 'Stop skipping in merges',
  '合并提交本身没有单独的更改，请标记它合入的提交': 'A merge commit has no change of its own; mark the commits it brought in',
  '这个提交已标记为忽略合并。': 'This commit is marked to be skipped in merges.',
  '其中 {marked} 个提交已标记为忽略合并。': '{marked} of them are marked to be skipped in merges.',
  '{count} 个提交已标记为忽略合并，默认不勾选。': 'Commits marked to be skipped: {count}. They start unticked.',
  '整个分支合并时，其中已标记忽略的提交也会一起合并进来。': 'Merging the whole branch also brings in commits marked to be skipped.',
  '未合并提交': 'Unmerged commits',
  '只列出最近的 300 个提交': 'Only the latest 300 commits are listed',
}
