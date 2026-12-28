import type { ReactNode } from 'react'
import { nameError } from '@shared/names'
import { Group } from '@/ui/Group'
import { grouped as groupedMenu } from '@/ui/Menu'
import { urlHint } from '@/git/prompts/remote'
import { RemoteRow, type SideTools } from './kit'

/** The remotes of the open repository, each with its branches (`rows`); `rest` belongs to no remote that is left. */
export function RemotesSection({
  side: { write, prompt, copy, popup },
  rid,
  remotes,
  rest,
  extra,
  forceOpen,
}: {
  side: SideTools
  rid: string
  remotes: { name: string; url: string; count: number; rows: ReactNode }[]
  rest: ReactNode
  extra: ReactNode
  /** A search found branches in it. */
  forceOpen: boolean
}) {
  return (
    <Group nested id={'remotes:' + rid} name="远程" count={remotes.length} extra={extra} folded forceOpen={forceOpen}>
      {remotes.map(({ name, url, count, rows }) => {
        const items = groupedMenu(
          [
            ['Fetch', () => write({ op: 'fetch', remote: name })],
            ['Fetch 并清理已删除的分支', () => write({ op: 'fetch', remote: name, prune: true })],
          ],
          [
            [
              '修改地址…',
              () =>
                prompt({
                  title: '编辑 {name}',
                  vars: { name },
                  hint: urlHint,
                  fields: ['地址'],
                  initial: [url],
                  confirm: '保存',
                  submit: ([url]) => write({ op: 'editRemote', name, url }),
                }),
            ],
            [
              '重命名…',
              () =>
                prompt({
                  title: '重命名远程 {name}',
                  vars: { name },
                  hint: '远程分支的跟踪关系会随之改名；其他电脑上的设置不受影响。',
                  fields: [
                    {
                      label: '新名称',
                      naming: true,
                      validate: (v) =>
                        nameError(v) || (v !== name && remotes.some((x) => x.name === v) ? '已有同名远程' : ''),
                    },
                  ],
                  initial: [name],
                  confirm: '重命名',
                  submit: ([next]) => void write({ op: 'renameRemote', name, next }),
                }),
            ],
          ],
          [
            ['复制名称', () => copy(name)],
            ['复制地址', () => copy(url)],
          ],
          [['移除远程…', () => write({ op: 'removeRemote', name }), 'danger']],
        )
        return (
          <RemoteRow key={name} {...{ name, url, count, items, popup }}>
            {rows}
          </RemoteRow>
        )
      })}
      {rest}
    </Group>
  )
}
