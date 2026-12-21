// A commit's signature state, as the detail and the hover card show it.
import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react'
import type { Detail } from '../../../shared/ipc'
import { useTx } from '../i18n'

const signatureText = {
  good: '签名有效',
  bad: '签名无效',
  unknown: '签名无法验证',
} as const

/** Nothing for an unsigned commit; otherwise an icon, the state and the signer. */
export function Signature({ signature, className }: { signature?: Detail['signature']; className: string }) {
  const t = useTx()
  if (!signature || signature.state === 'none') return null
  const Icon = signature.state === 'good' ? ShieldCheck : signature.state === 'bad' ? ShieldAlert : ShieldQuestion
  const text = t(signatureText[signature.state])
  return (
    <span className={className} data-state={signature.state} title={signature.signer ? text + ' · ' + signature.signer : text}>
      <Icon aria-hidden="true" />
      {text}
      {signature.signer && <small>{signature.signer}</small>}
    </span>
  )
}
