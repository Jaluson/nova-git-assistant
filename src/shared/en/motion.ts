/** English for the Chinese texts of one area, keyed by the Chinese text exactly as written in the code (see i18n-en.ts). */
export const motion: Record<string, string> = {
  '建议以「类型: 说明」开头，例如 feat: 增加搜索': 'Start with "type: description", for example feat: add search',
  '不常见的类型，常用的有 feat、fix、docs、refactor、test、chore': 'Unusual type. Common ones are feat, fix, docs, refactor, test and chore',
  类型建议使用小写: 'Use a lowercase type',
  冒号后还没有说明: 'Nothing after the colon yet',
  摘要末尾不需要句号: 'No full stop needed at the end of the summary',
  '摘要超过 50 个字符，建议精简': 'The summary is over 50 characters. Consider shortening it',
  '摘要超过 72 个字符': 'The summary is over 72 characters',
  '协作者邮箱（可选）': 'Co-author email (optional)',
  最近提交的作者: 'Authors of recent commits',
  '历史中取不到邮箱；不填时只写名字': 'Emails are not in the history. Without one, only the name is written',
  最近的提交里没有作者: 'No authors in recent commits',
  提交类型建议: 'Commit type suggestions',
  添加协作者: 'Add co-author',
  '修改上次提交会并入 {n} 个已暂存的文件': 'Amending takes in {n} staged files',
  '没有已暂存的文件，只会修改提交说明': 'No staged files. Only the message changes',
  将并入的已暂存文件: 'Staged files that will be included',
}
