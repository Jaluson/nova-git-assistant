// "Sign in with ChatGPT" for a local open-source app: the user signs in with their own browser, which hands the result
// back to a listener on this computer (developers.openai.com/siwc/token-sharing-open-source).
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { z } from 'zod'
import { mt } from '../lang'
import type { Fetcher } from './http'

const ISSUER = 'https://auth.openai.com'
const AUTHORIZE = ISSUER + '/api/accounts/authorize'
const TOKEN = ISSUER + '/api/accounts/oauth/token'
/** The only address the tokens of a sign-in are ever sent to. */
export const CHATGPT_API = 'https://api.openai.com/v1'
const PLAN_SCOPE = 'chatgpt.tokens.use.direct'
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`
const CALLBACK = '/auth/callback'

export const session = z.object({
  clientId: z.string(),
  account: z.string().optional(),
  access: z.string(),
  refresh: z.string(),
  /** When the access token runs out, in ms since 1970. */
  expires: z.number(),
})
export type Session = z.infer<typeof session>

/** `forget`: the saved client id no longer works, so the next sign-in registers anew. */
export class SignInError extends Error {
  constructor(
    message: string,
    readonly forget = false,
  ) {
    super(message)
  }
}

const tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  id_token: z.string().optional(),
  expires_in: z.number().positive(),
  scope: z.string().optional(),
})

async function post(fetcher: Fetcher, url: string, form: Record<string, string>, signal: AbortSignal) {
  let response: Response
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal,
      redirect: 'error',
    })
  } catch (e) {
    if (signal.aborted) throw Error('操作已取消', { cause: e })
    throw Error(`无法连接到 OpenAI：${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
  return { ok: response.ok, status: response.status, text: await response.text() }
}

async function exchange(fetcher: Fetcher, form: Record<string, string>, signal: AbortSignal) {
  const { ok, status, text } = await post(fetcher, TOKEN, { ...form, resource: CHATGPT_API }, signal)
  if (!ok) {
    // The body names what is wrong; it never carries a token.
    if (/invalid_client/.test(text)) throw new SignInError('登录配置已失效，请再登录一次', true)
    if (/invalid_grant|invalid_refresh_token|token_expired|refresh_token_/.test(text)) throw new SignInError('ChatGPT 登录已失效，请重新登录')
    throw new SignInError(`OpenAI 返回错误 ${status}：${text.slice(0, 300)}`)
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  const parsed = tokens.safeParse(data)
  if (!parsed.success) throw new SignInError('OpenAI 的登录回答无法识别')
  return parsed.data
}

const claims = z.object({ iss: z.string(), aud: z.union([z.string(), z.array(z.string())]), nonce: z.string(), email: z.string().optional() })

/**
 * The account of an ID token. It came straight from the token endpoint over TLS, which vouches for it, so the
 * signature is not checked again; it is only used to name the account.
 */
function account(idToken: string | undefined, clientId: string, nonce: string) {
  let data: unknown
  try {
    data = JSON.parse(Buffer.from(idToken?.split('.')[1] ?? '', 'base64url').toString('utf8'))
  } catch {
    data = undefined
  }
  const parsed = claims.safeParse(data)
  if (!parsed.success || parsed.data.iss !== ISSUER || parsed.data.nonce !== nonce || ![parsed.data.aud].flat().includes(clientId))
    throw new SignInError('OpenAI 的登录回答无法识别')
  return parsed.data.email
}

const page = (text: string) =>
  `<!doctype html><meta charset="utf-8"><title>Nova-Git</title><body style="font:16px system-ui;padding:3rem">${text}</body>`

/** Waits on 127.0.0.1 for the one callback that carries our `state`; anything else is turned away. */
function callback(server: Server, state: string, signal: AbortSignal) {
  return new Promise<URLSearchParams>((resolve, reject) => {
    const stop = () => reject(Error('操作已取消'))
    signal.throwIfAborted()
    signal.addEventListener('abort', stop, { once: true })
    server.on('request', (request, response) => {
      const url = URL.parse(request.url ?? '', 'http://127.0.0.1')
      if (url?.pathname !== CALLBACK || url.searchParams.get('state') !== state) {
        response.writeHead(404).end()
        return
      }
      const message = url.searchParams.has('error') ? mt('登录没有完成，可以关闭此页面。') : mt('登录已收到，请回到 Nova-Git。')
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(page(message))
      signal.removeEventListener('abort', stop)
      resolve(url.searchParams)
    })
  })
}

export async function signIn(o: {
  fetcher: Fetcher
  /** Opens the user's browser. */
  open: (url: string) => Promise<void>
  hostId: string
  /** The id an earlier sign-in was given; without it the app is registered. */
  clientId?: string | undefined
  signal: AbortSignal
}): Promise<Session> {
  const random = () => randomBytes(32).toString('base64url')
  const verifier = random()
  const state = random()
  const nonce = random()
  const server = createServer()
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}${CALLBACK}`
    const url = new URL(AUTHORIZE)
    url.search = new URLSearchParams({
      client_id: o.clientId ?? 'dynamic_agent_client',
      ...(!o.clientId && { agent_name_hint: 'Nova-Git' }),
      ext_agent_host_id: o.hostId,
      response_type: 'code',
      redirect_uri: redirect,
      scope: SCOPE,
      resource: CHATGPT_API,
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString()
    const answered = callback(server, state, o.signal)
    // Handled where it is awaited below; this keeps an abort during `open` from counting as unhandled.
    answered.catch(() => undefined)
    await o.open(url.href)
    const query = await answered
    const error = query.get('error')
    if (error === 'access_denied') throw new SignInError('你在浏览器里拒绝了授权')
    if (error) throw new SignInError(`OpenAI 返回错误 ${error.slice(0, 100)}`, true)
    const issued = query.get('client_id') ?? o.clientId
    const code = query.get('code')
    if (!code || !issued || issued === 'dynamic_agent_client' || (o.clientId && issued !== o.clientId))
      throw new SignInError('OpenAI 的登录回答无法识别', true)
    const t = await exchange(
      o.fetcher,
      { grant_type: 'authorization_code', client_id: issued, code, code_verifier: verifier, redirect_uri: redirect },
      o.signal,
    )
    if (t.scope !== undefined && !t.scope.split(' ').includes(PLAN_SCOPE)) throw new SignInError('这个账号没有授权使用订阅额度')
    const email = account(t.id_token, issued, nonce)
    return {
      clientId: issued,
      ...(email && { account: email }),
      access: t.access_token,
      refresh: t.refresh_token,
      expires: Date.now() + t.expires_in * 1000,
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

/** A new access token. The refresh token is replaced each time, so the result must be saved at once. */
export async function refresh(fetcher: Fetcher, old: Session, signal: AbortSignal): Promise<Session> {
  const t = await exchange(fetcher, { grant_type: 'refresh_token', client_id: old.clientId, refresh_token: old.refresh }, signal)
  return { ...old, access: t.access_token, refresh: t.refresh_token, expires: Date.now() + t.expires_in * 1000 }
}

/** Ends the sign-in at OpenAI. Best effort: the local copy is removed either way. */
export async function revoke(fetcher: Fetcher, old: Session, signal: AbortSignal) {
  const response = await fetcher(ISSUER + '/.well-known/openid-configuration', { signal, redirect: 'error' })
  const found = z.object({ revocation_endpoint: z.string().startsWith(ISSUER + '/') }).parse(await response.json())
  await post(
    fetcher,
    found.revocation_endpoint,
    { token: old.refresh, token_type_hint: 'refresh_token', client_id: old.clientId },
    signal,
  )
}
