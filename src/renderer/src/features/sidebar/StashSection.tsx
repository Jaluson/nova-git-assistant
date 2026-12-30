import type { Status } from '@shared/ipc'
import { IconStash } from '@/icons'
import { fullTime } from '@/lib/format'
import { T, useTx } from '@/lib/i18n'
import { Ago } from '@/ui/Ago'
import { Group } from '@/ui/Group'
import { grouped as groupedMenu, menuAt } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import type { Stash } from '@/git/context'
import { RowMenu, type SideTools } from './kit'

/** The stashes of the open repository. */
export function StashSection({
  side: { write, popup },
  rid,
  stashes,
  view,
}: {
  side: SideTools
  rid: string
  stashes: Status['stashes']
  view: (stash: Stash) => void
}) {
  const t = useTx()
  return (
    <Group nested id={'stash:' + rid} name="储藏" count={stashes.length}>
      {stashes.map(({ index, hash, message, date }) => {
        const items = groupedMenu(
          [['查看内容…', () => view({ index, hash, message, date })]],
          [
            ['弹出（恢复并删除）', () => write({ op: 'stashPop', index, hash })],
            ['应用（保留储藏）', () => write({ op: 'stashApply', index, hash })],
          ],
          [['删除储藏…', () => write({ op: 'stashDrop', index, hash }), 'danger']],
        )
        // Git's own wording: "WIP on <branch>: …" for work in progress, "On <branch>: …" for a named stash.
        const wip = /^WIP on /.test(message)
        // The short hash git puts before the subject of work in progress is left to the hint: the subject is what tells them apart.
        const text = message.replace(/^On [^:]+: /, '').replace(/^WIP on [^:]+: (?:[0-9a-f]{4,40} )?/, '')
        return (
          <div key={hash} className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
            <button
              {...tip([`stash@{${index}} · ${t(message)}`, fullTime(date), t('单击查看内容')].join('\n'))}
              onClick={() => view({ index, hash, message, date })}
              onKeyDown={(e) => {
                if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) popup(menuAt(e as never, items))
              }}
            >
              <IconStash />
              <span>
                {wip && (
                  <>
                    <T>进行中</T>
                    {': '}
                  </>
                )}
                <T>{text}</T>
              </span>
              <small>
                <Ago date={date} />
              </small>
            </button>
            <RowMenu title="储藏操作" label="{name} 储藏操作" name={`stash@{${index}}`} items={items} popup={popup} />
          </div>
        )
      })}
    </Group>
  )
}
