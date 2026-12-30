import { UNTRUSTED } from '../../shared/repos'

/** Chinese explanations for the Git failures users meet most. The original output is always kept. */
const rules: [RegExp, string][] = [
  [UNTRUSTED, '这个目录属于另一个系统账户（常见于其他磁盘、网络共享或从旧电脑拷来的文件夹），Git 出于安全拒绝读取。确认是你信任的仓库后，可以选择“信任此目录”。'],
  [/non-fast-forward|\(fetch first\)|tip of your current branch is behind|Updates were rejected/i, '远程有本地没有的提交。请先 Fetch/Pull，处理后再推送。'],
  [/not fully merged/i, '该分支还有未合并的提交，安全删除已拒绝。请先合并，或在确认无用后用其他工具强制删除。'],
  [/Authentication failed|could not read Username|terminal prompts disabled|Permission denied \(publickey/i, '认证失败。请先在 Git 凭据管理器或 SSH agent 中完成登录；应用不会询问密码。'],
  [/Could not resolve host|unable to access|Connection (?:timed out|refused|reset)|Failed to connect/i, '无法连接远程服务器。请检查网络、代理和远程地址。'],
  [/Host key verification failed/i, 'SSH 主机未被信任。请先在终端中连接一次该主机并确认指纹。'],
  [/would be overwritten by (?:merge|checkout)|untracked working tree files would be overwritten/i, '本地文件会被覆盖。请先提交、储藏或移走这些文件。'],
  [/Not possible to fast-forward|diverging branches|fatal: Not possible to fast-forward/i, '本地与远程分叉，无法快进。请先合并远程分支。'],
  [/CONFLICT|Automatic merge failed|could not apply/i, '出现合并冲突。请在编辑器中解决，暂存后提交；也可以中止本次操作。'],
  [/Please tell me who you are|unable to auto-detect email address|empty ident name/i, '尚未配置提交者姓名和邮箱。请在提交框中补全，或运行 git config。'],
  [/not a git repository/i, '该目录不是 Git 仓库，可能已被移动或删除。请重新定位。'],
  [/deleting the current branch is denied|refusing to delete the current branch|cannot delete .*default branch/i, '远程不允许删除它的默认分支。需要先在远程（如 GitHub 的仓库设置）把默认分支改成别的分支。'],
  [/is already (?:used|checked out) by worktree at/i, '这个分支已经在另一个工作树中检出，同一个分支不能同时在两处检出。可以直接打开那个工作树。'],
  [/cannot switch branch while/i, '请先完成或中止进行中的合并、变基、拣选或还原'],
  [/already exists/i, '同名对象已存在，请换一个名称。'],
  [/index\.lock|Unable to create .*\.lock/i, '另一个 Git 进程正在使用该仓库，或上次异常退出留下了 index.lock。确认没有其他 Git 程序后再删除该文件。'],
  [/nothing to commit|no changes added to commit/i, '没有已暂存的更改可提交。'],
  [/remote origin already exists|remote .* already exists/i, '该远程名称已存在。'],
  [/does not appear to be a git repository|Repository not found|repository .* not found/i, '远程仓库不存在或没有访问权限。请检查地址与权限。'],
  [/The current branch .* has no upstream branch/i, '当前分支没有上游分支。'],
  [/is not a valid branch name|not a valid ref/i, '名称无效，请避免空格和特殊字符。'],
]

/** Prepends a Chinese explanation when the Git output matches a known failure. */
export function explain(output: string): string {
  const hit = rules.find(([pattern]) => pattern.test(output))
  return hit ? `${hit[1]}\n\n${output}` : output
}
