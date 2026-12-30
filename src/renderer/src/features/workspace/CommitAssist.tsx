// Helpers under the commit form: format hints and the amend preview.
import { useMemo } from 'react'
import type { Status } from '@shared/ipc'
import { T, useTx } from '@/lib/i18n'
import { isStaged } from '@/lib/format'
import { useMorph } from '@/motion/morph'
import { tip } from '@/ui/Tooltip'
import { type LintCode, lintMessage } from '@/git/commitMessage'

/** What each hint says; the texts are written out so the i18n scan can find them. */
function Hint({ code }: { code: LintCode }) {
  switch (code) {
    case 'missingType':
      return <T>建议以「类型: 说明」开头，例如 feat: 增加搜索</T>
    case 'unknownType':
      return <T>不常见的类型，常用的有 feat、fix、docs、refactor、test、chore</T>
    case 'uppercaseType':
      return <T>类型建议使用小写</T>
    case 'emptyDescription':
      return <T>冒号后还没有说明</T>
    case 'trailingPeriod':
      return <T>摘要末尾不需要句号</T>
    case 'longish':
      return <T>摘要超过 50 个字符，建议精简</T>
    case 'tooLong':
      return <T>摘要超过 72 个字符</T>
  }
}

/**
 * Between the message and the commit button, and only there when it has something to say. With `lint` it shows format
 * hints for the subject; with `amend` it lists the staged files that the amended commit takes in. `message` is the
 * whole message (subject first).
 */
export function CommitAssist({
  status,
  message,
  amend,
  pushed,
  lint,
}: {
  status: Status
  message: string
  amend: boolean
  /** The upstream has the last commit: amending it is allowed, and says what has to follow. */
  pushed: boolean
  lint: boolean
}) {
  const t = useTx()
  const staged = useMemo(() => status.changes.filter(isStaged), [status.changes])
  const hints = lint ? lintMessage(message) : []
  const morph = useMorph()
  if (!hints.length && !amend) return null
  return (
    <div ref={morph} className="hx-assist" data-testid="commit-assist">
      {hints.map((h) => (
        <div ref={morph} key={h.code} className="hx-assist-hint" data-level={h.level === 'info' ? undefined : h.level} role="status">
          <Hint code={h.code} />
        </div>
      ))}
      {amend && (
        <div ref={morph} data-testid="amend-preview">
          {pushed && (
            <div className="hx-assist-hint" data-level="warn" role="status">
              <T>上次提交已推送：修改后请在分支菜单里选「强制推送到…」。不要先拉取，否则旧提交会回到分支上</T>
            </div>
          )}
          <div className="hx-assist-hint">
            {staged.length ? (
              <T vars={{ n: staged.length }}>{'修改上次提交会并入 {n} 个已暂存的文件'}</T>
            ) : (
              <T>没有已暂存的文件，只会修改提交说明</T>
            )}
          </div>
          {!!staged.length && (
            <ul className="hx-assist-files" aria-label={t('将并入的已暂存文件')}>
              {staged.map((c) => (
                <li key={c.path}>
                  <b>{c.x}</b>
                  <span {...tip(c.path)}>{c.path}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
