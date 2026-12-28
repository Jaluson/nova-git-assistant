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

async function request(fetcher: Fetcher, endpoint: Endpoint, url: string, signal: AbortSignal, body?: unknown, reasoned?: boolean) {
  let response: Response
  let text: string
  try {
    response = await fetcher(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers(endpoint), ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal,
      // A redirect would carry the key and the changes to an address the user never saw.
      redirect: 'error',
    })
    text = await response.text()
  } catch (e) {
    if (signal.aborted) throw Error('操作已取消', { cause: e })
    throw Error(`无法连接到 AI 供应商：${hide(e instanceof Error ? e.message : String(e), endpoint.key)}`, { cause: e })
  }
  if (limited(text) && !response.ok) throw overLimit()
  if (!response.ok) {
    const message = hide(text, endpoint.key).slice(0, 400)
    // Not every model takes every level, and no list says which.
    if (reasoned && [400, 422].includes(response.status))
      throw Error(`AI 供应商返回错误 ${response.status}（可以把推理强度改回默认再试）：${message}`)
    throw Error(`AI 供应商返回错误 ${response.status}：${message}`)
  }
  return text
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
  type: z.string(),
  delta: z.unknown().optional(),
  response: z.unknown().optional(),
  error: z.unknown().optional(),
  message: z.string().optional(),
})

/** The server-sent events of a Responses answer. Only `response.completed` is success. */
export function fromStream(body: string): Answer {
  let text = ''
  let cut = false
  let done = false
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw || raw === '[DONE]') continue
    const e = read(event, json(raw))
    if (e.type === 'response.output_text.delta' && typeof e.delta === 'string') text += e.delta
    else if (e.type === 'response.completed') done = true
    else if (e.type === 'response.incomplete') cut = done = true
    else if (e.type === 'response.failed' || e.type === 'error') {
      if (limited(raw)) throw overLimit()
      throw Error(`AI 供应商返回错误 ${e.type}：${raw.slice(0, 400)}`)
    }
    // Some servers send the text only in the closing event.
    if (done && !text && e.response) text = fromResponses(e.response).text
  }
  if (!done) throw Error('AI 供应商的回答中途断开，请重试')
  return { text, cut }
}

async function ask(fetcher: Fetcher, endpoint: Endpoint, question: Question, signal: AbortSignal): Promise<Answer> {
  const { model, system, prompt, effort } = question
  const extra = reasoning(endpoint, model, effort)
  const post = (body: object) => request(fetcher, endpoint, address(endpoint, model), signal, { ...body, ...extra }, !!effort)
  // No length or temperature settings where they can be left out: reasoning models and ChatGPT sign-ins refuse them.
  switch (endpoint.api) {
    case 'openai-completions': {
      const data = await post({
        model,
        stream: false,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      })
      const [choice] = read(chatReply, json(data)).choices
      return { text: choice!.message.content ?? '', cut: choice!.finish_reason === 'length' }
    }
    case 'openai-responses': {
      // Streamed, which a ChatGPT sign-in requires; a server that ignores it answers with one object.
      const data = await post({ model, instructions: system, input: [{ role: 'user', content: prompt }], store: false, stream: true })
      return data.trimStart().startsWith('{') ? fromResponses(json(data)) : fromStream(data)
    }
    case 'anthropic-messages': {
      // The one format that demands a length: room for the thinking some models do before they answer.
      const long = effort === 'high' || effort === 'xhigh' || effort === 'max'
      const data = await post({ model, max_tokens: long ? 16000 : 8192, system, messages: [{ role: 'user', content: prompt }] })
      const reply = read(messageReply, json(data))
      const text = reply.content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('')
      return { text, cut: reply.stop_reason === 'max_tokens' }
    }
    case 'google-generative-ai': {
      const data = await post({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      })
      const [candidate] = read(googleReply, json(data)).candidates
      const text = (candidate!.content?.parts ?? []).map((p) => (p.thought ? '' : (p.text ?? ''))).join('')
      return { text, cut: candidate!.finishReason === 'MAX_TOKENS' }
    }
  }
}

export async function complete(fetcher: Fetcher, endpoint: Endpoint, question: Question, signal: AbortSignal): Promise<string> {
  const { text, cut } = await ask(fetcher, endpoint, question, signal)
  if (!text.trim()) throw Error(cut ? '模型的回答被长度限制截断，请换一个模型' : '模型没有给出内容')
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
