import type { Command, Status } from '@shared/ipc'
import { grouped, type Options, submenu } from '@/ui/Menu'
import { lbl } from '@/ui/label'

/**
 * Menu of one tag: copy it, push it to a remote, delete the local tag or the tag on a remote. Shared by the sidebar,
 * the commit detail and anything else that shows a tag, so they all offer the same actions in the same order.
 * `changedRemote` is called after a push or a remote delete went through, so what was last found about the remotes can be brought up to date.
 */
export function tagActions(
  status: Status,
  tag: { name: string; hash: string },
  copy: (text: string) => void,
  write: (c: Command) => unknown,
  changedRemote?: () => void,
): Options {
  const remoteWrite = (c: Command) => {
    void Promise.resolve(write(c)).then((result) => {
      if (result !== null) changedRemote?.()
    })
  }
  return grouped(
    [
      ['复制标签名', () => copy(tag.name)],
      ['复制提交哈希', () => copy(tag.hash)],
    ],
    submenu(
      '推送',
      status.remotes.map(
        (r): Options[number] => [lbl('推送到 {remote}', { remote: r.name }), () => remoteWrite({ op: 'pushTag', remote: r.name, name: tag.name })],
      ),
    ),
    [
      ['删除本地标签…', () => void write({ op: 'tagDelete', name: tag.name }), 'danger'],
      ...submenu(
        '删除远程标签',
        status.remotes.map(
          (r): Options[number] => [
            lbl('从 {remote} 删除远程标签…', { remote: r.name }),
            () => remoteWrite({ op: 'tagDeleteRemote', remote: r.name, name: tag.name }),
            'danger',
          ],
        ),
      ),
    ],
  )
}
