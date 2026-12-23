/** "https://host/team/project.git" or "git@host:team/project" → "project", safe as a Windows folder name. */
export function cloneName(url: string) {
  const name =
    url
      .replace(/[?#].*$/, '')
      .replace(/[\\/]+$/, '')
      .split(/[\\/:]/)
      .pop()
      ?.replace(/\.git$/i, '') ?? ''
  const safe = name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '').replace(/^\.+/, '').slice(0, 80)
  if (!safe || /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(safe)) throw Error('无法从地址推断目录名，请选择空目录')
  return safe
}

/**
 * Why a new tag name is refused: the Git name rules, a tag that already has the name, or a branch with it
 * (`branches` lists local names and remote ones such as "origin/main").
 * Git allows a tag and a branch of one name, but then every command that takes "a branch or tag" cannot tell
 * which is meant, so the app does not create that.
 */
export function newTagError(name: string, existing: { tags: string[]; branches: string[] }): string {
  return (
    nameError(name) ||
    (existing.tags.includes(name) ? '已有同名标签' : existing.branches.includes(name) ? '已有同名分支，标签会与它混淆' : '')
  )
}

/** Why a new local branch name is refused; `except` is the branch being renamed. */
export function newBranchError(name: string, branches: { name: string; remote: boolean }[], except?: string): string {
  return nameError(name) || (name !== except && branches.some((b) => !b.remote && b.name === name) ? '已有同名分支' : '')
}

/** Same rule the main process enforces, so a form can explain a bad name before anything is sent. */
export const badName = /^[-+@]|[\s:~^?*[\\]|\.\.|@\{|^[./]|\/$|\p{Cc}/u
/** A Chinese explanation of why a branch, remote or tag name would be refused, or '' when it is fine. */
export function nameError(name: string): string {
  if (!name) return ''
  if (/\s/.test(name)) return '名称不能包含空格'
  if (/^[-+@.]/.test(name)) return '名称不能以 - + @ . 开头'
  if (/\.\./.test(name)) return '名称不能包含连续的点（..）'
  if (/@\{/.test(name)) return '名称不能包含 @{'
  if (/[:~^?*[\\]/.test(name)) return '名称不能包含 : ~ ^ ? * [ \\'
  if (/^\//.test(name)) return '名称不能以 / 开头'
  if (/\/$/.test(name)) return '名称不能以 / 结尾'
  if (/\/\//.test(name)) return '名称不能包含连续的 /'
  if (/\.lock$/i.test(name) || /\/\./.test(name)) return '名称的每一段不能以 . 开头或以 .lock 结尾'
  if (/\p{Cc}/u.test(name)) return '名称不能包含控制字符'
  return ''
}
