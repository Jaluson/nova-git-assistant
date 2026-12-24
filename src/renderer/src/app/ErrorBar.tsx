import { IconAlert, IconClose } from '@/icons'
import { T, useTx } from '@/lib/i18n'
import { tip } from '@/ui/Tooltip'
import { useMorph } from '@/motion/morph'
import type { RepoSessions } from './hooks/useRepoSessions'

/** The last failure in the open repository, with the ways out of it. */
export function ErrorBar({ sessions, show }: { sessions: RepoSessions; show: (dialog: string) => void }) {
  const { state, id, status, error, fail, manage } = sessions
  const t = useTx()
  const morph = useMorph()
  if (!error && !state?.warning) return null
  return (
    <div ref={morph} className="alert" role="alert">
      <IconAlert />
      <span className="selectable">
        <T>{error || state?.warning || ''}</T>
      </span>
      {error && (
        <button className="secondary" onClick={() => show('操作日志')}>
          <T>查看日志</T>
        </button>
      )}
      {id && !status && /safe\.directory|dubious ownership/i.test(error) && (
        <button className="secondary" onClick={() => manage({ op: 'trust', id })}>
          <T>信任此目录</T>
        </button>
      )}
      {id && !status && (
        <button className="secondary" onClick={() => manage({ op: 'locate', id })}>
          <T>重新定位</T>
        </button>
      )}
      <button
        className="secondary"
        onClick={() => {
          show('')
          void manage({ op: 'load' })
        }}
      >
        <T>重试</T>
      </button>
      {error && (
        <button {...tip(t('关闭错误'))} aria-label={t('关闭错误')} onClick={() => fail('')}>
          <IconClose />
        </button>
      )}
    </div>
  )
}
