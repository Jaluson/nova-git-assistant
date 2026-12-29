// The wire formats. One request, one whole answer; `fetcher` is Electron's net.fetch, which follows the system proxy.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Effort, HttpApi } from '../../shared/ai'
import { style } from '../../shared/aiEffort'

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>
export type Endpoint = { api: HttpApi; baseUrl: string; key?: string | undefined; modelsUrl?: string | undefined }
export type Question = { model: string; system: string; prompt: string; effort?: Effort | undefined }

/**
 * An Anthropic base address is written with or without /v1, a Google one with or without its version; an OpenAI one
 * always includes it.
 */
function address({ api, baseUrl }: Endpoint, model?: string) {
  const base = baseUrl.replace(/\/+$/, '')
  if (api === 'anthropic-messages') return base.replace(/\/v1$/, '') + (model ? '/v1/messages' : '/v1/models?limit=200')
  if (api === 'google-generative-ai') {
    const versioned = /\/v\d\w*$/.test(base) ? base : base + '/v1beta'
    if (!model) return versioned + '/models?pageSize=200'
    return `${versioned}/models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`
  }
  if (!model) return base + '/models'
  return base + (api === 'openai-responses' ? '/responses' : '/chat/completions')
}

function headers({ api, baseUrl, key }: Endpoint): Record<string, string> {
  // OpenCode asks a client to name itself and each conversation; every request here is a conversation of its own.
  const extra: Record<string, string> =
    URL.parse(baseUrl)?.hostname === 'opencode.ai' ? { 'user-agent': 'Nova-Git', 'x-opencode-session': randomUUID() } : {}
  if (api === 'anthropic-messages') return { ...extra, 'anthropic-version': '2023-06-01', ...(key && { 'x-api-key': key }) }
  if (!key) return extra
  return api === 'google-generative-ai' ? { ...extra, 'x-goog-api-key': key } : { ...extra, authorization: `Bearer ${key}` }
}

/** Gemini 2.5 takes a number of tokens where later models take a level. */
const BUDGETS: Record<Effort, number> = { off: 0, low: 1024, medium: 8192, high: 24576, xhigh: 24576, max: 24576 }

/** The request fields that ask for this much reasoning; every service names it its own way. */
export function reasoning({ api, baseUrl }: Endpoint, model: string, effort: Effort | undefined): Record<string, unknown> {
  if (!effort) return {}
  const off = effort === 'off'
  const level = off ? 'none' : effort
  if (api === 'openai-responses') return { reasoning: { effort: level } }
  if (api === 'anthropic-messages') return off ? { thinking: { type: 'disabled' } } : { output_config: { effort } }
  if (api === 'google-generative-ai') {
    const thinkingConfig = model.includes('gemini-2.5') ? { thinkingBudget: BUDGETS[effort] } : { thinkingLevel: effort }
    return { generationConfig: { thinkingConfig } }
  }
  switch (style(baseUrl)) {
    case 'openrouter':
      return { reasoning: { effort: level } }
    case 'thinking': {
      if (off) return { thinking: { type: 'disabled' } }
      // Kimi's K3 models always think and take a level only; its K2 models take the switch only.
      if (model.startsWith('kimi-k3')) return { reasoning_effort: effort }
      if (model.startsWith('kimi-k2')) return { thinking: { type: 'enabled' } }
      return { thinking: { type: 'enabled' }, reasoning_effort: effort }
    }
    case 'switch':
      return { enable_thinking: !off }
    case 'openai':
      return { reasoning_effort: level }
  }
}

/** Some relays repeat the key in their error text. */
const hide = (text: string, key?: string) => (key ? text.split(key).join('***') : text)

const unreadable = () => Error('AI 供应商的回答无法识别，请检查接口地址和协议')
/** What a ChatGPT sign-in answers when the plan's allowance is used up. */
const limited = (text: string) => /subscription_sharing_usage_(limit_exceeded|unavailable)/.test(text)
const overLimit = () => Error('ChatGPT 订阅的用量已用完，请在 ChatGPT 的用量设置里查看')

async function fetchResponse(fetcher: Fetcher, endpoint: Endpoint, url: string, signal: AbortSignal, body?: unknown) {
  try {
    return await fetcher(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers(endpoint), ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal,
      // A redirect would carry the key and the changes to an address the user never saw.
      redirect: 'error',
    })
  } catch (e) {
    if (signal.aborted) throw Error('操作已取消', { cause: e })
    throw Error(`无法连接到 AI 供应商：${hide(e instanceof Error ? e.message : String(e), endpoint.key)}`, { cause: e })
  }
}

function responseError(response: Response, text: string, endpoint: Endpoint, reasoned?: boolean) {
  if (limited(text) && !response.ok) throw overLimit()
  if (!response.ok) {
    const message = hide(text, endpoint.key).slice(0, 400)
    // Not every model takes every level, and no list says which.
    if (reasoned && [400, 422].includes(response.status))
      throw Error(`AI 供应商返回错误 ${response.status}（可以把推理强度改回默认再试）：${message}`)
    throw Error(`AI 供应商返回错误 ${response.status}：${message}`)
  }
}

async function request(fetcher: Fetcher, endpoint: Endpoint, url: string, signal: AbortSignal, body?: unknown, reasoned?: boolean) {
  const response = await fetchResponse(fetcher, endpoint, url, signal, body)
  const text = await responseText(response, endpoint, signal)
  responseError(response, text, endpoint, reasoned)
  return text
}

async function responseText(response: Response, endpoint: Endpoint, signal: AbortSignal) {
  try {
    return await response.text()
  } catch (e) {
    if (signal.aborted) throw Error('操作已取消', { cause: e })
    throw Error(`无法连接到 AI 供应商：${hide(e instanceof Error ? e.message : String(e), endpoint.key)}`, { cause: e })
  }
}

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (e) {
    throw Error(unreadable().message, { cause: e })
  }
}

function read<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw unreadable()
  return parsed.data
}

type Answer = { text: string; cut: boolean }
export type Incremental = (delta: string) => void

const chatReply = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }), finish_reason: z.string().nullish() })).min(1),
})
const messageReply = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  stop_reason: z.string().nullish(),
})
const googleReply = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).optional() }).optional(),
        finishReason: z.string().optional(),
      }),
    )
    .min(1),
})
const responsesReply = z.object({
  status: z.string().nullish(),
  output: z.array(z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() })),
})

function fromResponses(data: unknown): Answer {
  const reply = read(responsesReply, data)
  const parts = reply.output.flatMap((item) => item.content ?? [])
  return { text: parts.map((p) => (p.type === 'output_text' ? (p.text ?? '') : '')).join(''), cut: reply.status === 'incomplete' }
}

const event = z.object({
  type: z.string().optional(),
  delta: z.unknown().optional(),
  response: z.unknown().optional(),
  error: z.unknown().optional(),
  message: z.string().optional(),
})

function fromJson(api: HttpApi, data: unknown): Answer {
  switch (api) {
    case 'openai-completions': {
      const [choice] = read(chatReply, data).choices
      return { text: choice!.message.content ?? '', cut: choice!.finish_reason === 'length' }
    }
    case 'openai-responses':
      return fromResponses(data)
    case 'anthropic-messages': {
      const reply = read(messageReply, data)
      const text = reply.content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('')
      return { text, cut: reply.stop_reason === 'max_tokens' }
    }
    case 'google-generative-ai': {
      const [candidate] = read(googleReply, data).candidates
      const text = (candidate!.content?.parts ?? []).map((p) => (p.thought ? '' : (p.text ?? ''))).join('')
      return { text, cut: candidate!.finishReason === 'MAX_TOKENS' }
    }
  }
}

type SseEvent = { event: string; data: string }
function parseSseEvent(block: string): SseEvent {
  let eventName = ''
  const data: string[] = []
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') eventName = value
    else if (field === 'data') data.push(value)
  }
  return { event: eventName, data: data.join('\n') }
}

/** Read response bytes as UTF-8 and split SSE events without assuming fetch chunk boundaries. */
async function readStream(
  response: Response,
  endpoint: Endpoint,
  signal: AbortSignal,
  onEvent: (event: SseEvent) => void,
): Promise<string | undefined> {
  const reader = response.body?.getReader()
  if (!reader) return responseText(response, endpoint, signal)
  const decoder = new TextDecoder()
  const contentType = response.headers.get('content-type') ?? ''
  let mode: 'json' | 'sse' | undefined = /(?:application|text)\/[^;]*json/i.test(contentType) ? 'json' : undefined
  let buffer = ''
  let whole = ''
  const abort = () => void reader.cancel().catch(() => undefined)
  if (signal.aborted) abort()
  signal.addEventListener('abort', abort, { once: true })
  const dispatch = (block: string) => {
    const e = parseSseEvent(block)
    if (e.data) onEvent(e)
  }
  const consume = (chunk: string) => {
    if (mode === 'json') {
      whole += chunk
      return
    }
    buffer += chunk
    if (!mode) {
      const first = buffer.match(/\S/)?.[0]
      if (!first) return
      mode = first === '{' || first === '[' ? 'json' : 'sse'
      if (mode === 'json') {
        whole = buffer
        buffer = ''
        return
      }
    }
    while (mode === 'sse') {
      const separator = /\r?\n\r?\n/.exec(buffer)
      if (!separator || separator.index === undefined) break
      dispatch(buffer.slice(0, separator.index))
      buffer = buffer.slice(separator.index + separator[0].length)
    }
  }
  try {
    while (true) {
      if (signal.aborted) throw Error('操作已取消')
      let result: ReadableStreamReadResult<Uint8Array>
      try {
        result = await reader.read()
      } catch (e) {
        if (signal.aborted) throw Error('操作已取消', { cause: e })
        throw Error(`无法连接到 AI 供应商：${hide(e instanceof Error ? e.message : String(e), endpoint.key)}`, { cause: e })
      }
      if (signal.aborted) throw Error('操作已取消')
      if (result.done) break
      consume(decoder.decode(result.value, { stream: true }))
    }
    consume(decoder.decode())
    if (!mode) mode = 'sse'
    if (mode === 'json') return whole
    if (buffer.trim()) dispatch(buffer)
    return undefined
  } finally {
    signal.removeEventListener('abort', abort)
    reader.releaseLock()
  }
}

function streamUrl(endpoint: Endpoint, model: string) {
  const url = address(endpoint, model)
  if (endpoint.api !== 'google-generative-ai') return url
  return url.replace(/:generateContent(?:\?.*)?$/, ':streamGenerateContent') + '?alt=sse'
}

function streamBody(endpoint: Endpoint, question: Question) {
  const { model, system, prompt, effort } = question
  const extra = reasoning(endpoint, model, effort)
  switch (endpoint.api) {
    case 'openai-completions':
      return { model, stream: true, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], ...extra }
    case 'openai-responses':
      return { model, instructions: system, input: [{ role: 'user', content: prompt }], store: false, stream: true, ...extra }
    case 'anthropic-messages': {
      const long = effort === 'high' || effort === 'xhigh' || effort === 'max'
      return { model, max_tokens: long ? 16000 : 8192, system, messages: [{ role: 'user', content: prompt }], stream: true, ...extra }
    }
    case 'google-generative-ai':
      return {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        ...extra,
      }
  }
}

function nonStreamBody(endpoint: Endpoint, question: Question) {
  const body = streamBody(endpoint, question) as Record<string, unknown>
  return endpoint.api === 'google-generative-ai' ? body : { ...body, stream: false }
}

async function streamAnswer(
  response: Response,
  endpoint: Endpoint,
  signal: AbortSignal,
  onDelta?: Incremental,
): Promise<Answer> {
  let text = ''
  let cut = false
  let done = false
  const body = await readStream(response, endpoint, signal, ({ event: eventName, data: raw }) => {
    if (signal.aborted) return
    if (raw.trim() === '[DONE]') {
      if (endpoint.api === 'openai-completions') done = true
      return
    }
    if (!raw.trim()) return
    let payload: unknown
    try {
      payload = json(raw)
    } catch (e) {
      throw Error(unreadable().message, { cause: e })
    }
    if (payload && typeof payload === 'object' && (payload as { error?: unknown }).error) {
      const safe = hide(raw, endpoint.key)
      if (limited(safe)) throw overLimit()
      throw Error(`AI 供应商返回错误：${safe.slice(0, 400)}`)
    }
    if (endpoint.api === 'openai-completions') {
      const root = payload as { choices?: Array<{ delta?: { content?: unknown }; finish_reason?: unknown }> }
      for (const choice of root.choices ?? []) {
        if (typeof choice.delta?.content === 'string') {
          text += choice.delta.content
          onDelta?.(choice.delta.content)
        }
        if (typeof choice.finish_reason === 'string') {
          done = true
          cut ||= choice.finish_reason === 'length'
        }
      }
      return
    }
    if (endpoint.api === 'openai-responses') {
      const e = read(event, payload)
      const type = e.type || eventName
      if (type === 'response.output_text.delta' && typeof e.delta === 'string') {
        text += e.delta
        onDelta?.(e.delta)
      } else if (type === 'response.completed') done = true
      else if (type === 'response.incomplete') cut = done = true
      else if (type === 'response.failed' || type === 'error') {
        const safe = hide(raw, endpoint.key)
        if (limited(safe)) throw overLimit()
        throw Error(`AI 供应商返回错误 ${type}：${safe.slice(0, 400)}`)
      }
      if (done && !text && e.response) {
        const closing = fromResponses(e.response).text
        text = closing
        if (closing) onDelta?.(closing)
      }
      return
    }
    if (endpoint.api === 'anthropic-messages') {
      const root = payload as { type?: string; delta?: { type?: string; text?: string; stop_reason?: string } }
      const type = root.type || eventName
      if (type === 'content_block_delta' && root.delta?.type === 'text_delta' && typeof root.delta.text === 'string') {
        text += root.delta.text
        onDelta?.(root.delta.text)
      } else if (type === 'message_delta' && root.delta?.stop_reason === 'max_tokens') cut = true
      else if (type === 'message_stop') done = true
      else if (type === 'error') {
        const safe = hide(raw, endpoint.key)
        if (limited(safe)) throw overLimit()
        throw Error(`AI 供应商返回错误 ${type}：${safe.slice(0, 400)}`)
      }
      return
    }
    const googlePayload = payload && typeof payload === 'object' && 'candidates' in payload
      ? payload
      : { candidates: Array.isArray(payload) ? payload : [payload] }
    const parsed = googleReply.safeParse(googlePayload)
    if (!parsed.success) throw unreadable()
    for (const candidate of parsed.data.candidates) {
      for (const part of candidate.content?.parts ?? []) {
        if (!part.thought && part.text) {
          text += part.text
          onDelta?.(part.text)
        }
      }
      if (candidate.finishReason) {
        done = true
        cut ||= candidate.finishReason === 'MAX_TOKENS'
      }
    }
  })
  if (signal.aborted) throw Error('操作已取消')
  if (body !== undefined) {
    const answer = fromJson(endpoint.api, json(body))
    if (answer.text) onDelta?.(answer.text)
    return answer
  }
  if (!done) throw Error('AI 供应商的回答中途断开，请重试')
  return { text, cut }
}

async function ask(fetcher: Fetcher, endpoint: Endpoint, question: Question, signal: AbortSignal, onDelta?: Incremental): Promise<Answer> {
  const { model, effort } = question
  const body = streamBody(endpoint, question)
  const url = streamUrl(endpoint, model)
  const response = await fetchResponse(fetcher, endpoint, url, signal, body)
  if (!response.ok) {
    const errorText = await responseText(response, endpoint, signal)
    if (limited(errorText)) responseError(response, errorText, endpoint, !!effort)
    if ([400, 422].includes(response.status) && /stream/i.test(errorText)) {
      const fallbackUrl = address(endpoint, model)
      const retryBody = nonStreamBody(endpoint, question)
      const retry = await fetchResponse(fetcher, endpoint, fallbackUrl, signal, retryBody)
      const retryText = await responseText(retry, endpoint, signal)
      responseError(retry, retryText, endpoint, !!effort)
      const answer = fromJson(endpoint.api, json(retryText))
      if (answer.text) onDelta?.(answer.text)
      return answer
    }
    responseError(response, errorText, endpoint, !!effort)
  }
  return streamAnswer(response, endpoint, signal, onDelta)
}

export async function complete(
  fetcher: Fetcher,
  endpoint: Endpoint,
  question: Question,
  signal: AbortSignal,
  onDelta?: Incremental,
): Promise<string> {
  const { text, cut } = await ask(fetcher, endpoint, question, signal, onDelta)
  // What a length limit broke off is not the answer; the caller has seen it arrive and may show it as unfinished.
  if (cut) throw Error('模型的回答被长度限制截断，请换一个模型')
  if (!text.trim()) throw Error('模型没有给出内容')
  return text
}

const modelId = z.string().min(1).max(200)
/** OpenAI and Anthropic list `data`, Google and a ChatGPT sign-in list `models`, each in its own shape. */
const modelList = z.union([
  z.object({ data: z.array(z.object({ id: modelId })) }),
  z.object({
    models: z.array(
      z.object({
        slug: modelId.optional(),
        visibility: z.string().optional(),
        name: modelId.optional(),
        supportedGenerationMethods: z.array(z.string()).optional(),
      }),
    ),
  }),
])

export async function listModels(fetcher: Fetcher, endpoint: Endpoint, signal: AbortSignal): Promise<string[]> {
  const list = read(modelList, json(await request(fetcher, endpoint, endpoint.modelsUrl ?? address(endpoint), signal)))
  if ('data' in list)
    return list.data
      .map((m) => m.id)
      .sort()
      .slice(0, 500)
  return list.models
    .flatMap((m) => {
      // A ChatGPT list is already in the order to offer it in.
      if (m.slug) return m.visibility === 'list' ? [m.slug] : []
      const usable = !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')
      return m.name && usable ? [m.name.replace(/^models\//, '')] : []
    })
    .slice(0, 500)
}
