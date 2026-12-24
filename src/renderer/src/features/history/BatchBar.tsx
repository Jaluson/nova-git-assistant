// Owner: R4. The bar that floats at the bottom of the list while several commits are picked.
import type { KeyboardEvent, Ref } from 'react'
import { IconClose, IconCopy, IconGitCompare, IconLayers, IconPick } from '@/icons'
import type { Commit } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { tip } from '@/ui/Tooltip'
import { FloatGlass } from '@/ui/Glass'
import { type Shared, short } from './types'
import { isPushed } from './commitActions'
import { presetSquash } from './rebaseModel'

/** `commits` are in list order (newest first). Cherry-picking replays them oldest first. */
export function BatchBar({ shared, commits, clear, ref }: { shared: Shared; commits: Commit[]; clear: () => void; ref?: Ref<HTMLDivElement> }) {
  const t = useTx()
  const { status, copy, write, prompt, open } = shared
  const newest = commits[0]
  const oldest = commits.at(-1)
  const count = commits.length
  // A run where each commit is the first parent of the one above it: compared as one change (what the run did,
  // from just below its oldest commit). Any other picks compare the oldest with the newest.
  const run =
    count > 1 && commits.every((c, i) => i === count - 1 || c.parents[0] === commits[i + 1]!.hash) && !!oldest?.parents[0]
  const here = !status.detached && !!status.branch
  const dirty = status.changes.length > 0
  const busy = !!status.operation
  const pushed = !!oldest && isPushed(status, oldest.hash)
  const known = !!oldest && (shared.reach ? shared.reach.has(oldest.hash) : true)

  const pickReason = !here
    ? t('需要先切换到一个分支')
    : busy
      ? t('有进行中的操作，请先完成或中止')
      : dirty
        ? t('工作区有未提交的更改，请先提交或储藏')
        : ''
  const squashReason = !open
    ? t('此处不能整理提交')
    : !here
      ? t('需要先切换到一个分支')
      : busy
        ? t('有进行中的操作，请先完成或中止')
        : !known
          ? t('这些提交不在当前分支上')
          : pushed
            ? t('已推送的提交不可改写')
            : count < 2
              ? t('至少选择两个提交')
              : ''

  const pickAll = () => {
    const order = [...commits].reverse()
    prompt({
      title: '拣选 {count} 个提交',
      vars: { count: order.length, branch: status.branch },
      hint: '按从旧到新的顺序把这些提交依次应用到 {branch}。某一个遇到冲突时会停在那里，可在工作区中止。',
      fields: [],
      confirm: '拣选',
      submit: () =>
        void (async () => {
          for (const c of order) {
            const merge = c.parents.length > 1
            const error = await write({ op: 'cherryPick', hash: c.hash, ...(merge ? { mainline: 1 } : {}) })
            if (error) break
          }
        })(),
    })
  }

  // Esc inside the bar clears the pick, like in the list.
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      clear()
    }
  }

  return (
    <div ref={ref} className="hx-detail-batchwrap">
      <div
        className="hx-detail-batch float"
        data-fade
        data-testid="batch-bar"
        role="toolbar"
        aria-label={t('批量操作')}
        onKeyDown={onKey}
      >
        <FloatGlass />
        <span className="hx-detail-count" aria-live="polite">
          <T vars={{ count }}>{'已选 {count} 个提交'}</T>
        </span>
        <span className="hx-detail-sep" aria-hidden="true" />
        <button
          disabled={!open || count < 2}
          {...tip(!open || count < 2
              ? t('至少选择两个提交')
              : run
                ? t('查看这 {count} 个连续提交合起来的改动', { count })
                : count === 2
                  ? t('比较这两个提交')
                  : t('比较最旧与最新的提交（{from} … {to}）', { from: short(oldest!.hash), to: short(newest.hash) }))}
          onClick={() => open?.({ kind: 'compare', from: run ? oldest!.parents[0]! : oldest!.hash, to: newest.hash })}
        >
          <IconGitCompare aria-hidden="true" />
          <T>比较</T>
        </button>
        <button disabled={!!pickReason} {...tip(pickReason || t('按从旧到新的顺序拣选到当前分支'))} onClick={pickAll}>
          <IconPick aria-hidden="true" />
          <T>拣选到当前分支</T>
        </button>
        <button
          disabled={!!squashReason}
          {...tip(squashReason || t('在交互式变基面板中合并这些提交'))}
          onClick={() => {
            // The panel starts with these commits already set to squash into the oldest.
            presetSquash(oldest!.hash, commits.map((c) => c.hash))
            open?.({ kind: 'rebase', from: oldest!.hash })
          }}
        >
          <IconLayers aria-hidden="true" />
          <T>合并为一个</T>
        </button>
        <button {...tip(t('复制所选提交的哈希'))} onClick={() => copy(commits.map((c) => c.hash).join('\n'), '复制提交哈希').run()}>
          <IconCopy aria-hidden="true" />
          <T>复制哈希</T>
        </button>
        <span className="hx-detail-sep" aria-hidden="true" />
        <button {...tip(t('清空选择（Esc）'))} aria-label={t('清空选择')} onClick={clear}>
          <IconClose aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
