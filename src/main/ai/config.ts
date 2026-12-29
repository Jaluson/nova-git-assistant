// The AI providers on disk, in a file of their own: keys must not reach the settings file or its backup.
import { randomUUID } from 'node:crypto'
import { copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { aiApi, type AiProvider, type AiState, baseUrl, type Effort, effort } from '../../shared/ai'
import { CHATGPT_API, type Session, session } from './chatgpt'

const stored = z.object({
  id: z.string(),
  name: z.string(),
  api: aiApi,
  baseUrl: baseUrl.optional(),
  /** Encrypted by the system, base64. */
  key: z.string().optional(),
  /** The environment variable that holds the key, read when it is used. */
  keyEnv: z.string().optional(),
  /** A ChatGPT sign-in: who it is, and its tokens, encrypted like a key. */
  signIn: z.object({ account: z.string().optional(), session: z.string() }).optional(),
  models: z.array(z.string()),
  efforts: z.record(z.string(), z.array(effort)).optional(),
  /** The user agreed that changes may be sent to this provider. */
  agreed: z.boolean().optional(),
  /** The same for more than what is being committed: diffs of files and commits, and conflicts. */
  agreedMore: z.boolean().optional(),
})
export type StoredProvider = z.infer<typeof stored>
const file = z.object({
  providers: z.array(stored),
  use: z.object({ provider: z.string(), model: z.string(), effort: effort.optional() }).optional(),
  /** What a ChatGPT sign-in keeps between sign-ins: the name of this installation and the id it was given. */
  chatgpt: z.object({ hostId: z.string(), clientId: z.string().optional() }).optional(),
})
type File = z.infer<typeof file>

/** What a provider is made from, with its key still in the clear. */
export type NewProvider = Pick<StoredProvider, 'name' | 'api' | 'baseUrl' | 'keyEnv' | 'models'> & { key?: string }

/** Electron's safeStorage, or a stand-in in tests. */
export type Vault = {
  isEncryptionAvailable(): boolean
  encryptString(text: string): Buffer
  decryptString(data: Buffer): string
}

export class AiConfig {
  private value: File = { providers: [] }
  private warning = ''
  private loaded?: Promise<void>
  private pending = Promise.resolve()
  constructor(
    private path: string,
    private vault: Vault,
  ) {}
  load() {
    return (this.loaded ??= this.read())
  }
  private async read() {
    try {
      this.value = file.parse(JSON.parse(await readFile(this.path, 'utf8')))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      const backup = this.path + '.invalid-' + randomUUID()
      await copyFile(this.path, backup)
      this.warning = `配置不可读，原文件已备份到 ${backup}。`
    }
  }
  private update(change: (draft: File) => void) {
    const job = this.pending.then(async () => {
      const draft = structuredClone(this.value)
      change(draft)
      const next = file.parse(draft)
      const temp = this.path + '.' + randomUUID()
      try {
        await writeFile(temp, JSON.stringify(next), { flag: 'wx', flush: true, mode: 0o600 })
        await rename(temp, this.path)
      } finally {
        await rm(temp, { force: true })
      }
      this.value = next
      this.warning = ''
    })
    this.pending = job.catch(() => undefined)
    return job
  }
  get use() {
    return this.value.use
  }
  find(id: string) {
    return this.value.providers.find((p) => p.id === id)
  }
  get providers(): readonly StoredProvider[] {
    return this.value.providers
  }
  private encrypt(key: string) {
    // Never stored in the clear: without the system's encryption there is no key on disk at all.
    if (!this.vault.isEncryptionAvailable()) throw Error('系统加密不可用，无法保存密钥')
    return this.vault.encryptString(key).toString('base64')
  }
  /** The key to send, or undefined when the provider needs none. */
  key(provider: StoredProvider, env: NodeJS.ProcessEnv = process.env) {
    if (provider.keyEnv) {
      const value = env[provider.keyEnv]?.trim()
      if (!value) throw Error(`环境变量 ${provider.keyEnv} 未设置`)
      return value
    }
    if (!provider.key) return undefined
    try {
      return this.vault.decryptString(Buffer.from(provider.key, 'base64'))
    } catch {
      throw Error('密钥无法解密，请删除后重新添加')
    }
  }
  /** What the next sign-in presents itself as; the installation is named the first time. */
  async chatgpt() {
    if (!this.value.chatgpt) await this.update((v) => (v.chatgpt = { hostId: `urn:uuid:${randomUUID()}` }))
    return this.value.chatgpt!
  }
  forgetClient() {
    return this.update((v) => {
      delete v.chatgpt?.clientId
    })
  }
  private seal(s: Session) {
    return { ...(s.account && { account: s.account }), session: this.encrypt(JSON.stringify(s)) }
  }
  session(provider: StoredProvider): Session {
    try {
      return session.parse(JSON.parse(this.vault.decryptString(Buffer.from(provider.signIn!.session, 'base64'))))
    } catch {
      throw Error('密钥无法解密，请删除后重新添加')
    }
  }
  /** Keeps a sign-in; a second one replaces the first. Returns the provider's id. */
  async signedIn(s: Session) {
    const signIn = this.seal(s)
    const id = this.value.providers.find((p) => p.signIn)?.id ?? randomUUID()
    await this.update((v) => {
      v.chatgpt = { hostId: v.chatgpt!.hostId, clientId: s.clientId }
      const old = v.providers.find((p) => p.id === id)
      if (old) old.signIn = signIn
      else v.providers.push({ id, name: 'ChatGPT', api: 'openai-responses', baseUrl: CHATGPT_API, models: [], signIn })
      v.use ??= { provider: id, model: '' }
    })
    return id
  }
  /** After a refresh: the old refresh token no longer works, so this is written before the new one is used. */
  keep(id: string, s: Session) {
    const signIn = this.seal(s)
    return this.update((v) => {
      const provider = v.providers.find((p) => p.id === id)
      if (provider) provider.signIn = signIn
    })
  }
  async add(list: NewProvider[]) {
    const added = list.map(({ key, ...rest }) => ({ ...rest, id: randomUUID(), ...(key && { key: this.encrypt(key) }) }))
    await this.update((v) => {
      v.providers.push(...added)
      const first = added[0]
      if (!v.use && first) v.use = { provider: first.id, model: first.models[0] ?? '' }
    })
    return added.map((p) => p.id)
  }
  remove(id: string) {
    return this.update((v) => {
      v.providers = v.providers.filter((p) => p.id !== id)
      if (v.use?.provider === id) delete v.use
    })
  }
  setUse(provider: string, model: string, level?: Effort) {
    return this.update((v) => {
      if (!v.providers.some((p) => p.id === provider)) throw Error('供应商已删除')
      v.use = { provider, model, ...(level && { effort: level }) }
    })
  }
  setModels(id: string, models: string[], efforts?: Record<string, Effort[]>) {
    return this.update((v) => {
      const provider = v.providers.find((p) => p.id === id)
      if (!provider) throw Error('供应商已删除')
      provider.models = models
      if (efforts) provider.efforts = efforts
      if (v.use?.provider === id && !v.use.model && provider.api !== 'codex-cli') v.use.model = models[0] ?? ''
    })
  }
  agree(id: string, more = false) {
    return this.update((v) => {
      const provider = v.providers.find((p) => p.id === id)
      if (provider) provider[more ? 'agreedMore' : 'agreed'] = true
    })
  }
  /** What the page is told: no key, only where it comes from. */
  state(): AiState {
    const providers = this.value.providers.map((p): AiProvider => ({
      id: p.id,
      name: p.name,
      api: p.api,
      models: p.models,
      ...(p.efforts && { efforts: p.efforts }),
      ...(p.baseUrl && { baseUrl: p.baseUrl }),
      ...(p.keyEnv && { keyEnv: p.keyEnv }),
      ...(p.signIn?.account && { account: p.signIn.account }),
      key: p.signIn ? 'chatgpt' : p.api === 'codex-cli' ? 'cli' : p.keyEnv ? 'env' : p.key ? 'stored' : 'none',
    }))
    return { providers, ...(this.value.use && { use: this.value.use }), ...(this.warning && { warning: this.warning }) }
  }
}
