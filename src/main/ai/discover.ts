// What this computer already has set up for AI. Read only, and only when the user asks; nothing found is run.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { z } from 'zod'
import { type AiFound, httpApi, apiKey, baseUrl } from '../../shared/ai'
import { vendorNamed, vendors } from '../../shared/aiVendors'
import { codexSignedIn, locateCodex } from './codex'
import type { NewProvider, StoredProvider } from './config'
import { type Fetcher, listModels } from './http'

/** A finding with what is needed to add it. The provider part never reaches the page. */
export type Candidate = Omit<AiFound, 'status' | 'models'> & { provider?: NewProvider; reason?: string }

/** Services on this computer, asked for their models. */
const LOCAL = vendors.filter((v) => v.id === 'ollama' || v.id === 'lmstudio')
/** The entries of a pi models.json or an omp models.yml that this app can use, and why it cannot use the others. */
const providerEntry = z.object({
  baseUrl: z.string().optional(),
  api: z.string().optional(),
  apiKey: z.string().optional(),
  models: z.array(z.object({ id: z.string().min(1).max(200), api: z.string().optional() })).optional(),
})
const modelsFile = z.object({ providers: z.record(z.string(), z.unknown()) })

export function fromModels(text: string, source: 'pi' | 'omp', from: string): Candidate[] {
  let data: unknown
  try {
    data = load(text)
  } catch {
    return [{ id: `${source}:file`, name: source, from, reason: '无法读取这个配置文件' }]
  }
  const parsed = modelsFile.safeParse(data)
  if (!parsed.success) return []
  return Object.entries(parsed.data.providers).map(([key, raw]): Candidate => {
    const base = { id: `${source}:${key}`, name: key.slice(0, 80), from }
    const entry = providerEntry.safeParse(raw)
    if (!entry.success) return { ...base, reason: '无法读取这个配置文件' }
    const known = vendorNamed(key)
    const api = httpApi.safeParse(entry.data.api ?? entry.data.models?.[0]?.api ?? known?.api)
    if (!api.success) return { ...base, reason: '暂不支持它使用的协议' }
    const address = baseUrl.safeParse(entry.data.baseUrl ?? known?.baseUrl)
    if (!address.success) return { ...base, reason: '没有可用的接口地址' }
    const secret = entry.data.apiKey?.trim()
    // `!command` asks for a program to be run for the key; a scan never runs anything.
    if (secret?.startsWith('!')) return { ...base, address: address.data, reason: '密钥来自命令，Nova 不执行' }
    const variable = secret && /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(secret) ? secret : undefined
    if (secret && !variable && !apiKey.safeParse(secret).success) return { ...base, address: address.data, reason: '密钥格式无法识别' }
    return {
      ...base,
      address: address.data,
      provider: {
        name: base.name,
        api: api.data,
        baseUrl: address.data,
        models: (entry.data.models ?? []).filter((m) => !m.api || m.api === api.data).map((m) => m.id).slice(0, 500),
        ...(variable ? { keyEnv: variable } : secret ? { key: secret } : {}),
      },
    }
  })
}

/** auth.json of pi or opencode: API keys by provider name. Subscription sign-ins are left alone. */
export function fromAuth(text: string, source: 'pi' | 'opencode', from: string): Candidate[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return []
  }
  if (!data || typeof data !== 'object') return []
  return Object.entries(data).flatMap(([name, value]): Candidate[] => {
    const entry = z.object({ type: z.enum(['api_key', 'api']), key: apiKey }).safeParse(value)
    if (!entry.success) return []
    const id = `${source}-auth:${name}`
    const known = vendorNamed(name)
    if (!known) return [{ id, name: name.slice(0, 80), from, reason: '不认识这个服务商，请手动添加' }]
    const provider = { name: known.name, api: known.api, baseUrl: known.baseUrl, models: known.models ?? [], key: entry.data.key }
    return [{ id, name: known.name, from, address: known.baseUrl, provider }]
  })
}

/** Keys the environment of this app holds, referred to by the variable's name rather than copied. */
export function fromEnvironment(env: NodeJS.ProcessEnv): Candidate[] {
  return vendors.flatMap((known): Candidate[] => {
    const variable = known.env.find((v) => env[v]?.trim())
    if (!variable) return []
    const address = baseUrl.safeParse(known.id === 'anthropic' && env.ANTHROPIC_BASE_URL ? env.ANTHROPIC_BASE_URL : known.baseUrl)
    if (!address.success) return []
    const provider = { name: known.name, api: known.api, baseUrl: address.data, models: known.models ?? [], keyEnv: variable }
    return [{ id: `env:${known.id}`, name: known.name, from: variable, address: address.data, provider }]
  })
}

/** The model named at the top of Codex's config.toml, before any table. */
export const codexModel = (config: string) => /^\s*model\s*=\s*"([\w.:-]+)"/m.exec(config.split(/^\s*\[/m)[0]!)?.[1]

async function codex(env: NodeJS.ProcessEnv, home: string, signal: AbortSignal): Promise<Candidate[]> {
  const program = locateCodex(env)
  if (!program) return []
  const base = { id: 'codex', name: 'Codex', from: 'codex login status' }
  const signedIn = await codexSignedIn(program, signal).catch(() => false)
  if (!signedIn) return [{ ...base, reason: '尚未登录，请先运行 codex login' }]
  const config = await readFile(join(env.CODEX_HOME || join(home, '.codex'), 'config.toml'), 'utf8').catch(() => '')
  const model = codexModel(config)
  return [{ ...base, provider: { name: 'Codex', api: 'codex-cli', models: model ? [model] : [] } }]
}

async function local(fetcher: Fetcher, signal: AbortSignal): Promise<Candidate[]> {
  const found = await Promise.all(
    LOCAL.map(async ({ id, name, baseUrl: address }): Promise<Candidate | undefined> => {
      const limit = AbortSignal.any([signal, AbortSignal.timeout(800)])
      const models = await listModels(fetcher, { api: 'openai-completions', baseUrl: address }, limit).catch(() => undefined)
      if (!models) return undefined
      return { id, name, from: address, address, provider: { name, api: 'openai-completions', baseUrl: address, models } }
    }),
  )
  return found.filter((c) => !!c)
}

export async function discover(fetcher: Fetcher, signal: AbortSignal, env = process.env, home = homedir()): Promise<Candidate[]> {
  const read = (path: string) => readFile(join(home, path), 'utf8').catch(() => undefined)
  const dataHome = env.XDG_DATA_HOME || join(home, '.local', 'share')
  const [omp, pi, auth, opencode, fromCodex, servers] = await Promise.all([
    read('.omp/agent/models.yml'),
    read('.pi/agent/models.json'),
    read('.pi/agent/auth.json'),
    readFile(join(dataHome, 'opencode', 'auth.json'), 'utf8').catch(() => undefined),
    codex(env, home, signal),
    local(fetcher, signal),
  ])
  const claude: Candidate[] = existsSync(join(home, '.claude', '.credentials.json'))
    ? [{ id: 'claude', name: 'Claude Code', from: '~/.claude/.credentials.json', reason: '订阅不允许给第三方应用使用' }]
    : []
  return [
    ...fromCodex,
    ...(omp ? fromModels(omp, 'omp', '~/.omp/agent/models.yml') : []),
    ...(pi ? fromModels(pi, 'pi', '~/.pi/agent/models.json') : []),
    ...(auth ? fromAuth(auth, 'pi', '~/.pi/agent/auth.json') : []),
    ...(opencode ? fromAuth(opencode, 'opencode', '~/.local/share/opencode/auth.json') : []),
    ...fromEnvironment(env),
    ...servers,
    ...claude,
  ]
}

/** What the page is told about a finding; `existing` are the providers already added. */
export function describe(c: Candidate, existing: readonly StoredProvider[]): AiFound {
  const { provider, ...rest } = c
  // A ChatGPT sign-in shares OpenAI's address but is not the provider an API key would add.
  const added =
    !!provider &&
    existing.some((p) => !p.signIn && p.api === provider.api && (p.api === 'codex-cli' || p.baseUrl === provider.baseUrl))
  return { ...rest, models: provider?.models.length ?? 0, status: added ? 'added' : provider ? 'ready' : 'unsupported' }
}
