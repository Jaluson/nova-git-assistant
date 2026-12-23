import { useContext } from 'react'
import { CircleAlert } from 'lucide-react'
import type { AskRequest } from '@shared/ipc'
import { T } from '@/lib/i18n'
import { Dialog, Leave } from '@/ui/Dialog'

/**
 * The main process's question (for example, before a push or a discard), in the app's own dialog.
 * Cancel has the focus, as with the system dialog it replaces, so Enter does not go ahead by accident.
 */
export function Ask({ ask, answer }: { ask: AskRequest; answer: (ok: boolean) => void }) {
  return (
    <Dialog title="请确认" close={() => answer(false)}>
      <AskBody ask={ask} answer={answer} />
    </Dialog>
  )
}
function AskBody({ ask, answer }: { ask: AskRequest; answer: (ok: boolean) => void }) {
  const leave = useContext(Leave)
  return (
    <div className="pad ask">
      <p className={'ask-head' + (ask.danger ? ' danger' : '')}>
        <CircleAlert aria-hidden="true" />
        <span>
          <T>{ask.message}</T>
        </span>
      </p>
      {ask.detail && (
        <p className="ask-detail">
          <T>{ask.detail}</T>
        </p>
      )}
      <footer>
        <button type="button" className="secondary" data-autofocus onClick={() => leave(() => answer(false))}>
          <T>{ask.cancel}</T>
        </button>
        <button type="button" className={ask.danger ? 'danger' : 'primary'} onClick={() => leave(() => answer(true))}>
          <T>{ask.ok}</T>
        </button>
      </footer>
    </div>
  )
}
