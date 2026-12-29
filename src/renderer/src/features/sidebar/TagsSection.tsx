import { useState } from 'react'
import type { Status } from '@shared/ipc'
import { newBranchError } from '@shared/names'
import { IconCheck, IconFunnel, IconGlobe, IconTag } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { Group } from '@/ui/Group'
import { grouped as groupedMenu, menuAt } from '@/ui/Menu'
import { tip } from '@/ui/Tooltip'
import { tagActions } from '@/git/tagActions'
import { remoteStates, remoteStateText, type TagRemotes, tagSync } from '@/git/useTagRemotes'
import { HeadMenu, menuByKey, RowMenu, type SideTools } from './kit'

/** The tags of the open repository, and which of them the remotes lack. */
export function TagsSection({
  side: { write, prompt, copy, popup },
  rid,
  status,
  tagRemotes,
  revealCommit,
}: {
  side: SideTools
  rid: string
  status: Status
  /** What the remotes were last found to have of the tags. */
  tagRemotes: TagRemotes
  /** Opens the history with this commit selected. */
  revealCommit: (hash: string) => void
}) {
  const t = useTx()
  const { remotes } = status
  const [onlyUnpushed, filterUnpushed] = useState(false)
  // Which tags some remote lacks, as of the last check; the filter only applies while there is one.
  const { unpushed } = tagRemotes
  const filtering = onlyUnpushed && !!unpushed
  const shownTags = status.tags.filter((x) => !filtering || unpushed.has(x.name))
  return (
    <Group
      nested
      id={'tags:' + rid}
      name="标签"
      folded
      count={status.tags.length}
      extra={
        !!status.tags.length &&
        !!remotes.length && (
          <>
            {/* A filter that is on stays in view, to be turned off; else both actions are in the menu. */}
            {filtering && (
              <button {...tip(t('只看远程没有的标签'))} aria-label={t('只看远程没有的标签')} aria-pressed data-on onClick={() => filterUnpushed(false)}>
                <IconFunnel />
              </button>
            )}
            {unpushed ? (
              <HeadMenu
                label="标签操作"
                popup={popup}
                busy={tagRemotes.checking}
                items={[
                  ['重新检查标签是否已推送', () => void tagRemotes.check()],
                  [filtering ? '显示全部标签' : '只看远程没有的标签', () => filterUnpushed(!filtering)],
                ]}
              />
            ) : (
              <button
                {...tip(t('检查标签是否已推送'))}
                aria-label={t('检查标签是否已推送')}
                aria-busy={tagRemotes.checking}
                disabled={tagRemotes.checking}
                onClick={() => void tagRemotes.check()}
              >
                {tagRemotes.checking ? <span className="spinner" aria-hidden="true" /> : <IconGlobe />}
              </button>
            )}
          </>
        )
      }
    >
      {shownTags.map((tag) => {
        const { name, hash } = tag
        const items = groupedMenu([['在历史中查看', () => revealCommit(hash)]], [
          [
            '从此标签新建分支…',
            () =>
              prompt({
                title: '从标签 {name} 新建分支',
                vars: { name },
                hint: '新分支从这个标签指向的提交开始，并立即切换过去。',
                fields: [
                  {
                    label: '分支名称',
                    naming: true,
                    validate: (v) => newBranchError(v, status.branches),
                  },
                ],
                confirm: '创建并切换',
                submit: ([created]) => void write({ op: 'create', name: created, from: `refs/tags/${name}` }),
              }),
          ],
          [
            '检出此标签（分离 HEAD）…',
            () =>
              prompt({
                title: '检出标签 {name}',
                vars: { name },
                hint:
                  '检出后 HEAD 会脱离分支：之后在这里做的提交不属于任何分支，切回分支后可能找不到。要在这里继续开发，请先从它新建分支。有改动会被覆盖时，Git 会拒绝切换。',
                fields: [],
                confirm: '检出',
                submit: () => void write({ op: 'checkout', hash }),
              }),
          ],
        ], tagActions(status, tag, copy, write, tagRemotes.recheck))
        const found = remoteStates(remotes, tagRemotes.answers, tag)
        const sync = tagSync(found)
        const said = found.map((r) => t(remoteStateText[r.state], { remote: r.remote }))
        return (
          <div key={name} className="tree" onContextMenu={(e) => popup(menuAt(e, items))}>
            <button
              {...tip([`${name} → ${hash.slice(0, 8)}`, tag.message, ...said].filter(Boolean).join('\n'))}
              onClick={menuByKey(items, popup)}
            >
              <IconTag />
              <span>{name}</span>
              {sync && <i className="tag-sync" data-state={sync} role="img" aria-label={said.join('，')} />}
              <small>
                <code>{hash.slice(0, 7)}</code>
              </small>
            </button>
            <RowMenu title="标签操作" label="{name} 标签操作" name={name} items={items} popup={popup} />
          </div>
        )
      })}
      {filtering && !!status.tags.length && !unpushed.size && (
        <div className="hint hint-empty">
          <IconCheck aria-hidden="true" />
          <span>
            <T>每个标签远程都有</T>
          </span>
        </div>
      )}
    </Group>
  )
}
