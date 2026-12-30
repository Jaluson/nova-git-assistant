// The AI providers: what was added, what a scan of this computer finds, and which one writes commit messages.
import { type FormEvent, useEffect, useState } from 'react'
import type { AiFound, AiProvider, AiRequest, AiState, Effort, HttpApi } from '@shared/ai'
import { efforts } from '@shared/aiEffort'
import { vendorAt, vendors } from '@shared/aiVendors'
import { single } from '@/lib/press'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { errorText } from '@/git/session'
import { Select } from '@/ui/Select'
import { SettingsGroup } from './SettingsGroup'

const kinds: Record<AiProvider['api'], string> = {
  'openai-completions': 'OpenAI 兼容',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic',
  'google-generative-ai': 'Google Gemini',
  'codex-cli': '本机 Codex 程序',
}
const formats: HttpApi[] = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']

const levels: Record<Effort, string> = {
  off: '不推理',
  low: '低强度',
  medium: '中等强度',
  high: '高强度',
  xhigh: '超高强度',
  max: '最高强度',
}

type Note = { text: string; vars?: Record<string, number>; error?: boolean }

export function AiSection() {
  const t = useTx()
  const [state, setState] = useState<AiState>()
  const [found, setFound] = useState<AiFound[]>()
  /** What is being waited for; one thing at a time. */
  const [busy, setBusy] = useState<string>()
  const [note, setNote] = useState<Note>()
  const [removing, setRemoving] = useState<string>()
  const [adding, setAdding] = useState(false)
  /** The sign-in being waited for in the browser, by the name the main process knows it under. */
  const [signing, setSigning] = useState('')
  const failed = (e: unknown) => setNote({ text: errorText(e), error: true })

  useEffect(() => {
    window.nova.ai({ op: 'state' }).then((r) => setState(r.state), failed)
  }, [])

  async function send(request: AiRequest, waiting: string) {
    setBusy(waiting)
    setNote(undefined)
    try {
      const reply = await window.nova.ai(request)
      setState(reply.state)
      if (reply.found) setFound(reply.found)
      return reply
    } catch (e) {
      failed(e)
    } finally {
      setBusy(undefined)
    }
  }
  async function signIn() {
    if (signing) return void window.nova.ai({ op: 'cancel', job: signing }).catch(failed)
    const job = crypto.randomUUID()
    setSigning(job)
    await send({ op: 'signin', job }, 'signin')
    setSigning('')
  }
  async function test(id: string) {
    const reply = await send({ op: 'test', id }, 'test:' + id)
    if (reply) setNote({ text: '连接正常，可用模型 {count} 个', vars: { count: reply.tested ?? 0 } })
  }
  async function remove(id: string) {
    setRemoving(undefined)
    // The findings of an earlier scan would still call it added.
    if (await send({ op: 'remove', id }, 'remove')) setFound(undefined)
  }

  const providers = state?.providers ?? []
  const used = providers.find((p) => p.id === state?.use?.provider)
  const model = state?.use?.model ?? ''
  const models = used ? [...new Set([...(model ? [model] : []), ...used.models])] : []
  const effort = state?.use?.effort
  const choices = used && (used.api === 'codex-cli' || model) ? efforts(used, model) : []
  /** A change of provider or model keeps the reasoning level where the new one takes it. */
  const use = (provider: AiProvider, next: string, level = effort) =>
    void send({ op: 'use', provider: provider.id, model: next, ...(level && efforts(provider, next).includes(level) && { effort: level }) }, 'use')

  return (
    <>
      {(note || state?.warning) && (
        <div className="settings-note selectable" data-error={!note || note.error || undefined} role="status">
          <T vars={note?.vars}>{note?.text ?? state!.warning!}</T>
        </div>
      )}
      <SettingsGroup title="供应商">
        {!providers.length && (
          <div className="settings-row">
            <div className="settings-text">
              <small>
                <T>还没有添加。可以扫描本机已有的订阅和配置，或手动添加。</T>
              </small>
            </div>
          </div>
        )}
        {providers.map((p) => (
          <div className="settings-row" key={p.id}>
            <div className="settings-text">
              <strong>{p.name}</strong>
              <small>
                <T>{p.key === 'chatgpt' ? 'ChatGPT 订阅' : kinds[p.api]}</T>
                {p.account && ` · ${p.account}`}
                {p.baseUrl && p.key !== 'chatgpt' && ` · ${p.baseUrl}`}
                {p.keyEnv && ` · ${p.keyEnv}`}
              </small>
              <VendorNote baseUrl={p.baseUrl} />
            </div>
            <div className="settings-actions">
              <button type="button" className="secondary" disabled={!!busy} aria-busy={busy === 'test:' + p.id} onClick={() => void test(p.id)}>
                {busy === 'test:' + p.id && <span className="spinner" aria-hidden="true" />}
                <T>{busy === 'test:' + p.id ? '获取中…' : '获取模型'}</T>
              </button>
              {removing === p.id ? (
                <button type="button" className="secondary danger" disabled={!!busy} onClick={() => void remove(p.id)}>
                  <T>确认删除</T>
                </button>
              ) : (
                <button type="button" className="secondary" disabled={!!busy} onClick={() => setRemoving(p.id)}>
                  <T>删除</T>
                </button>
              )}
            </div>
          </div>
        ))}
        <div className="settings-row">
          <div className="settings-text">
            <strong>
              <T>ChatGPT 订阅</T>
            </strong>
            <small>
              <T>{signing ? '请在打开的浏览器里完成登录' : '在浏览器里登录自己的账号，用订阅额度调用，不需要 API 密钥'}</T>
            </small>
          </div>
          <button type="button" className="secondary" disabled={!!busy && !signing} onClick={single(() => void signIn())}>
            {signing && <span className="spinner" aria-hidden="true" />}
            <T>{signing ? '取消登录' : '用 ChatGPT 账号登录'}</T>
          </button>
        </div>
        <div className="settings-row">
          <div className="settings-text">
            <small>
              <T>扫描只在点击时进行，读取 Codex 的登录状态和设置、pi、omp 与 opencode 的配置、相关环境变量和本机模型服务；Claude Code 只看是否登录过。</T>
            </small>
          </div>
          <div className="settings-actions">
            <button type="button" className="secondary" aria-expanded={adding} onClick={() => setAdding(!adding)}>
              <T>手动添加</T>
            </button>
            <button type="button" className="primary" disabled={!!busy} aria-busy={busy === 'scan'} onClick={() => void send({ op: 'scan' }, 'scan')}>
              {busy === 'scan' && <span className="spinner" aria-hidden="true" />}
              <T>{busy === 'scan' ? '扫描中…' : '扫描本机'}</T>
            </button>
          </div>
        </div>
        {adding && (
          <ProviderFields
            busy={!!busy}
            add={async (request) => {
              if (await send(request, 'add')) setAdding(false)
            }}
          />
        )}
      </SettingsGroup>
      {found && (
        <SettingsGroup title="扫描结果">
          {!found.length && (
            <div className="settings-row">
              <div className="settings-text">
                <small>
                  <T>没有找到可以添加的订阅或配置。</T>
                </small>
              </div>
            </div>
          )}
          {found.map((f) => (
            <div className="settings-row" key={f.id}>
              <div className="settings-text">
                <strong>{f.name}</strong>
                <small>
                  {f.from}
                  {f.address && f.address !== f.from && ` · ${f.address}`}
                  {!!f.models && (
                    <>
                      {' · '}
                      <T vars={{ count: f.models }}>{'{count} 个模型'}</T>
                    </>
                  )}
                </small>
                {f.reason && (
                  <small>
                    <T>{f.reason}</T>
                  </small>
                )}
              </div>
              {f.status !== 'unsupported' && (
                <button
                  type="button"
                  className="secondary"
                  disabled={!!busy || f.status === 'added'}
                  onClick={() => void send({ op: 'import', ids: [f.id] }, 'import')}
                >
                  <T>{f.status === 'added' ? '已添加' : '添加'}</T>
                </button>
              )}
            </div>
          ))}
        </SettingsGroup>
      )}
      {!!providers.length && (
        <SettingsGroup title="用途">
          <div className="settings-row">
            <div className="settings-text">
              <strong>
                <T>提交说明</T>
              </strong>
              <small>
                <T>根据要提交的改动生成，只填进输入框，不会自动提交。推理强度越高越慢</T>
              </small>
            </div>
            <div className="settings-actions">
              <Select
                label={t('供应商')}
                value={used?.id ?? ''}
                onChange={(id) => {
                  const next = providers.find((p) => p.id === id)
                  if (next) use(next, next.api === 'codex-cli' ? '' : (next.models[0] ?? ''))
                }}
                options={[...(used ? [] : [{ value: '', label: '请选择' }]), ...providers.map((p) => ({ value: p.id, label: p.name }))]}
              />
              {used && (used.api === 'codex-cli' || models.length > 0) && (
                <Select
                  label={t('模型')}
                  value={model}
                  onChange={(next) => use(used, next)}
                  options={[
                    ...(used.api === 'codex-cli' ? [{ value: '', label: '默认模型' }] : []),
                    ...models.map((m) => ({ value: m, label: m })),
                  ]}
                />
              )}
              {used && used.api !== 'codex-cli' && !models.length && (
                <ModelName key={used.id} save={(next) => use(used, next)} />
              )}
              {used && choices.length > 0 && (
                <Select
                  label={t('推理强度')}
                  value={effort ?? ''}
                  onChange={(level) => void send({ op: 'use', provider: used.id, model, ...(level && { effort: level }) }, 'use')}
                  options={[
                    { value: '' as const, label: '默认强度' },
                    ...choices.map((c) => ({ value: c, label: c === 'high' && choices.length === 2 ? '开启推理' : levels[c] })),
                  ]}
                />
              )}
            </div>
          </div>
        </SettingsGroup>
      )}
    </>
  )
}

/** What to know before this service's key is used here. */
function VendorNote({ baseUrl }: { baseUrl: string | undefined }) {
  const note = vendorAt(baseUrl)?.note
  return note ? (
    <small className="settings-warn">
      <T>{note}</T>
    </small>
  ) : null
}

/** For a provider that lists no models: the name is typed in. */
function ModelName({ save }: { save: (model: string) => void }) {
  const t = useTx()
  const tp = useTxPrimary()
  const [value, setValue] = useState('')
  return (
    <input
      aria-label={t('模型')}
      placeholder={tp('模型名称')}
      value={value}
      maxLength={200}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value.trim() && save(value.trim())}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

function ProviderFields({ busy, add }: { busy: boolean; add: (request: AiRequest) => Promise<void> }) {
  const t = useTx()
  const tp = useTxPrimary()
  const [vendor, setVendor] = useState('')
  const [name, setName] = useState('')
  const [api, setApi] = useState<HttpApi>('openai-completions')
  const [address, setAddress] = useState('')
  const [key, setKey] = useState('')
  const [models, setModels] = useState('')
  const ready = !!name.trim() && /^https?:\/\/[^\s@]+$/.test(address.trim()) && !/\s/.test(key.trim())
  // Choosing a service fills in what is known about it; only the key is left to type.
  const choose = (id: string) => {
    setVendor(id)
    const known = vendors.find((v) => v.id === id)
    setName(known?.name ?? '')
    setApi(known?.api ?? 'openai-completions')
    setAddress(known?.baseUrl ?? '')
    setModels(known?.models?.join(', ') ?? '')
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    void add({
      op: 'add',
      provider: {
        name: name.trim(),
        api,
        baseUrl: address.trim(),
        ...(key.trim() && { key: key.trim() }),
        models: models.split(/[\s,，]+/).filter(Boolean),
      },
    })
  }
  return (
    <form className="settings-row settings-form" onSubmit={submit}>
      <div className="settings-actions">
        <Select
          label={t('服务商')}
          value={vendor}
          onChange={choose}
          options={[{ value: '', label: '自定义' }, ...vendors.map((v) => ({ value: v.id, label: v.name, ...(v.plan && { tag: '订阅' }) }))]}
        />
        <Select label={t('接口协议')} value={api} onChange={setApi} options={formats.map((f) => ({ value: f, label: kinds[f] }))} />
      </div>
      <VendorNote baseUrl={address} />
      <input aria-label={t('名称')} placeholder={tp('名称')} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <input
        aria-label={t('接口地址')}
        placeholder={vendors.find((v) => v.api === api)?.baseUrl}
        value={address}
        maxLength={500}
        spellCheck={false}
        onChange={(e) => setAddress(e.target.value)}
      />
      <input
        type="password"
        autoComplete="off"
        aria-label={t('API 密钥')}
        placeholder={tp('API 密钥（本机服务可留空）')}
        value={key}
        maxLength={4096}
        onChange={(e) => setKey(e.target.value)}
      />
      <input
        aria-label={t('模型')}
        placeholder={tp('模型名称，多个用逗号分隔（可留空，添加后自动获取）')}
        value={models}
        maxLength={4000}
        spellCheck={false}
        onChange={(e) => setModels(e.target.value)}
      />
      <div className="settings-actions">
        <button type="submit" className="primary" disabled={!ready || busy}>
          <T>添加</T>
        </button>
      </div>
    </form>
  )
}
