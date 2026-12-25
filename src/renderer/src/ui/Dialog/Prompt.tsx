import { useContext, useState } from 'react'
import { IconAlert, IconDone } from '@/icons'
import { useMorph } from '@/motion/morph'
import type { Vars } from '@shared/i18n'
import { T } from '@/lib/i18n'
import { Dialog, Leave } from './Dialog'

export type Field =
  | string
  | {
      label: string
      optional?: boolean
      multiline?: boolean
      hint?: string
      /** Returns an explanation while the value is not acceptable, or '' when it is. */
      validate?: (value: string) => string
      /** The value is a new name: one that `validate` accepts is said to be free. */
      naming?: boolean
    }
export type Form = {
  title: string
  /** Values for the placeholders in the title, hint, labels and button texts. */
  vars?: Vars
  fields: Field[]
  initial?: string[]
  submit: (values: string[]) => void
  hint?: string
  confirm?: string
  /** Going ahead loses something: the focus starts on Cancel, so Enter does not go ahead by accident. */
  danger?: boolean
  /** Fills field `to` from field `from` as it is typed, until `to` is edited by hand. */
  follow?: { from: number; to: number; value: (source: string) => string }
  /** A second way to go ahead, shown between Cancel and the confirm button; it checks the fields too. */
  alternative?: { label: string; submit: (values: string[]) => void }
}
export function Prompt({ form, close }: { form: Form; close: () => void }) {
  const morph = useMorph()
  const fields = form.fields.map((f) => (typeof f === 'string' ? { label: f } : f))
  const [values, setValues] = useState(() => fields.map((_, i) => form.initial?.[i] ?? ''))
  const [touched, touch] = useState(false)
  const [edited, setEdited] = useState(false)
  const leave = useContext(Leave)
  const errors = fields.map((f, i) => {
    const v = values[i].trim()
    if (!v) return !f.optional && touched ? '请填写此项' : ''
    return f.validate?.(v) ?? ''
  })
  const bad = errors.some(Boolean) || fields.some((f, i) => !f.optional && !values[i].trim())
  return (
    <Dialog title={form.title} vars={form.vars} close={close}>
      <form
        className="pad"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          touch(true)
          if (bad) {
            e.currentTarget.querySelector<HTMLElement>('[aria-invalid=true], input:placeholder-shown')?.focus()
            return
          }
          const trimmed = values.map((v) => v.trim())
          const alternative = (e.nativeEvent as SubmitEvent).submitter?.dataset.alternative !== undefined
          leave(() => {
            close()
            if (alternative) form.alternative!.submit(trimmed)
            else form.submit(trimmed)
          })
        }}
      >
        {form.hint && (
          <p>
            <T vars={form.vars}>{form.hint}</T>
          </p>
        )}
        {fields.map((f, i) => {
          const props = {
            name: f.label,
            required: !f.optional,
            autoComplete: 'off',
            value: values[i],
            onChange: (e: { target: { value: string } }) => {
              const follow = form.follow
              if (follow && i === follow.to) setEdited(true)
              setValues((prev) =>
                prev.map((v, j) =>
                  j === i
                    ? e.target.value
                    : follow && i === follow.from && j === follow.to && !edited
                      ? follow.value(e.target.value.trim())
                      : v,
                ),
              )
            },
            maxLength: 4096,
            'aria-invalid': !!errors[i] || undefined,
            'aria-describedby': errors[i] ? 'err-' + i : undefined,
          }
          return (
            <label key={f.label}>
              <span>
                <T vars={form.vars}>{f.label}</T> {f.optional && <small><T>{'（可选）'}</T></small>}
              </span>
              {f.multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
              {errors[i] ? (
                <small key="error" ref={morph} id={'err-' + i} className="field-error" role="alert">
                  <IconAlert aria-hidden="true" />
                  <T>{errors[i]}</T>
                </small>
              ) : f.naming && values[i].trim() && values[i].trim() !== (form.initial?.[i] ?? '').trim() ? (
                <small key="ok" ref={morph} className="field-ok">
                  <IconDone aria-hidden="true" className="check" />
                  <T>名称可用</T>
                </small>
              ) : (
                f.hint && (
                  <small>
                    <T vars={form.vars}>{f.hint}</T>
                  </small>
                )
              )}
            </label>
          )
        })}
        <footer>
          <button type="button" className="secondary" data-autofocus={form.danger || undefined} onClick={() => leave(close)}>
            <T>取消</T>
          </button>
          {form.alternative && (
            <button className="secondary" data-alternative disabled={touched && bad}>
              <T vars={form.vars}>{form.alternative.label}</T>
            </button>
          )}
          <button className={form.danger ? 'danger' : 'primary'} disabled={touched && bad}>
            <T vars={form.vars}>{form.confirm ?? '确认'}</T>
          </button>
        </footer>
      </form>
    </Dialog>
  )
}
