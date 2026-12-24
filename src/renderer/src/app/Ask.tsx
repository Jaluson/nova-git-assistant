import { useContext, useState } from 'react'
import { IconAlert } from '@/icons'
import type { AskRequest } from '@shared/ipc'
import { T } from '@/lib/i18n'
import { Dialog, Leave } from '@/ui/Dialog'

type Answer = (ok: boolean, more?: { other?: boolean; remember?: boolean }) => void

/**
 * The main process's question (for example, before a push or a discard), in the app's own dialog.
 * Cancel has the focus, as with the system dialog it replaces, so Enter does not go ahead by accident.
 */
export function Ask({ ask, answer }: { ask: AskRequest; answer: Answer }) {
  return (
    <Dialog title="请确认" close={() => answer(false)}>
      <AskBody ask={ask} answer={answer} />
    </Dialog>
  )
}
function AskBody({ ask, answer }: { ask: AskRequest; answer: Answer }) {
  const leave = useContext(Leave)
  const [remember, setRemember] = useState(false)
  return (
    <div className="pad ask">
      <p className={'ask-head' + (ask.danger ? ' danger' : '')}>
        <i className="ask-icon" aria-hidden="true">
          <IconAlert />
        </i>
        <span>
          <T>{ask.message}</T>
        </span>
      </p>
      {ask.detail && (
        // Line by line, so each sentence has its translation right under it and a path is not said twice.
        <div className="ask-detail">
          {ask.detail
            .trimEnd()
            .split('\n')
            .map((line, i) => (
              <div key={i}>{line ? <T>{line}</T> : <br />}</div>
            ))}
        </div>
      )}
      {ask.remember && (
        <label className="ask-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <T>{ask.remember}</T>
        </label>
      )}
      <footer>
        <button type="button" className="secondary" data-autofocus onClick={() => leave(() => answer(false))}>
          <T>{ask.cancel}</T>
        </button>
        {ask.other && (
          <button type="button" className="secondary" onClick={() => leave(() => answer(true, { other: true, remember }))}>
            <T>{ask.other}</T>
          </button>
        )}
        <button type="button" className={ask.danger ? 'danger' : 'primary'} onClick={() => leave(() => answer(true, { remember }))}>
          <T>{ask.ok}</T>
        </button>
      </footer>
    </div>
  )
}
