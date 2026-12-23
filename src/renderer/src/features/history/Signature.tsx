// A commit's signature state, as the detail and the hover card show it.
import { IconShieldAlert, IconShieldCheck, IconShieldQuestion } from '@/icons'
import type { Detail } from '@shared/ipc'
import { useTx } from '@/lib/i18n'
import { tip } from '@/ui/Tooltip'

const signatureText = {
  good: '签名有效',
  bad: '签名无效',
  unknown: '签名无法验证',
} as const

/** Nothing for an unsigned commit; otherwise an icon, the state and the signer. */
export function Signature({ signature, className }: { signature?: Detail['signature']; className: string }) {
  const t = useTx()
  if (!signature || signature.state === 'none') return null
  const Icon = signature.state === 'good' ? IconShieldCheck : signature.state === 'bad' ? IconShieldAlert : IconShieldQuestion
  const text = t(signatureText[signature.state])
  return (
    <span className={className} data-state={signature.state} {...tip(signature.signer ? text + ' · ' + signature.signer : text)}>
      <Icon aria-hidden="true" />
      {text}
      {signature.signer && <small>{signature.signer}</small>}
    </span>
  )
}
