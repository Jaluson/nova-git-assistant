import { expect, test, vi } from 'vitest'
import { complete, type Endpoint, type Fetcher } from '../src/main/ai/http'

const question = { model: 'model-1', system: 'system', prompt: 'prompt' }
const encoder = new TextEncoder()

function responseFromBytes(bytes: Uint8Array, headers = { 'content-type': 'text/event-stream' }) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        // One byte per chunk splits both SSE records and every multibyte UTF-8 character.
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    }),
    { headers },
  )
}

function sse(body: string) {
  return responseFromBytes(encoder.encode(body))
}

const protocols: Array<{ name: string; endpoint: Endpoint; body: string; expectedUrl: string }> = [
  {
    name: 'chat completions',
    endpoint: { api: 'openai-completions', baseUrl: 'https://api.example/v1' },
    body:
      'data: {"choices":[{"delta":{"content":"你好"},"finish_reason":null}]}\r\n\r\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\n' +
      'data: [DONE]\r\n\r\n',
    expectedUrl: 'https://api.example/v1/chat/completions',
  },
  {
    name: 'responses',
    endpoint: { api: 'openai-responses', baseUrl: 'https://api.example/v1' },
    body:
      'event: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"你好"}\r\n\r\n' +
      'event: response.completed\r\ndata: {"type":"response.completed"}\r\n\r\n',
    expectedUrl: 'https://api.example/v1/responses',
  },
  {
    name: 'Anthropic',
    endpoint: { api: 'anthropic-messages', baseUrl: 'https://api.example' },
    body:
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}\n\n' +
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    expectedUrl: 'https://api.example/v1/messages',
  },
  {
    name: 'Google',
    endpoint: { api: 'google-generative-ai', baseUrl: 'https://api.example/v1beta' },
    body: 'data: {"candidates":[{"content":{"parts":[{"text":"你好"}]},"finishReason":"STOP"}]}\n\n',
    expectedUrl: 'https://api.example/v1beta/models/model-1:streamGenerateContent?alt=sse',
  },
]

test.each(protocols)('$name streams decoded text from arbitrarily split bytes', async ({ endpoint, body, expectedUrl }) => {
  const fetcher = vi.fn<Fetcher>().mockResolvedValue(sse(body))
  const deltas: string[] = []
  await expect(complete(fetcher, endpoint, question, new AbortController().signal, (delta) => deltas.push(delta))).resolves.toBe('你好')
  expect(deltas.join('')).toBe('你好')
  expect(fetcher).toHaveBeenCalledOnce()
  const [url, init] = fetcher.mock.calls[0]!
  expect(url).toBe(expectedUrl)
  if (endpoint.api === 'google-generative-ai') expect(JSON.parse(String(init.body))).not.toHaveProperty('stream')
  else expect(JSON.parse(String(init.body))).toMatchObject({ stream: true })
})

test('a stream without its protocol completion marker is reported as interrupted', async () => {
  const fetcher = vi.fn<Fetcher>().mockResolvedValue(sse('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'))
  await expect(complete(fetcher, protocols[0]!.endpoint, question, new AbortController().signal)).rejects.toThrow('回答中途断开')
})

test('aborting a pending reader cancels it and emits no more text', async () => {
  const controller = new AbortController()
  let beganReading!: () => void
  const reading = new Promise<void>((resolve) => (beganReading = resolve))
  let cancelled = false
  const response = new Response(
    new ReadableStream<Uint8Array>({
      pull() {
        beganReading()
      },
      cancel() {
        cancelled = true
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  )
  const fetcher = vi.fn<Fetcher>().mockResolvedValue(response)
  const onDelta = vi.fn()
  const pending = complete(fetcher, protocols[0]!.endpoint, question, controller.signal, onDelta)
  await reading
  controller.abort()
  await expect(pending).rejects.toThrow('取消')
  expect(cancelled).toBe(true)
  expect(onDelta).not.toHaveBeenCalled()
})

test('ordinary JSON returned to a streaming request uses the existing response parser', async () => {
  const fetcher = vi.fn<Fetcher>().mockResolvedValue(
    new Response(JSON.stringify({ choices: [{ message: { content: 'json answer' }, finish_reason: 'stop' }] }), {
      headers: { 'content-type': 'application/json' },
    }),
  )
  await expect(complete(fetcher, protocols[0]!.endpoint, question, new AbortController().signal)).resolves.toBe('json answer')
  expect(fetcher).toHaveBeenCalledOnce()
})

test('only stream-related 400/422 responses trigger one non-stream retry', async () => {
  const fetcher = vi
    .fn<Fetcher>()
    .mockResolvedValueOnce(new Response('stream is unsupported', { status: 422 }))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ choices: [{ message: { content: 'retry answer' }, finish_reason: 'stop' }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    )
  await expect(complete(fetcher, protocols[0]!.endpoint, question, new AbortController().signal)).resolves.toBe('retry answer')
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(JSON.parse(String(fetcher.mock.calls[1]![1].body))).toMatchObject({ stream: false })
})

test.each([
  { status: 400, message: 'bad request', calls: 1 },
  { status: 500, message: 'stream is unsupported', calls: 1 },
])('does not retry unrelated HTTP errors ($status)', async ({ status, message, calls }) => {
  const fetcher = vi.fn<Fetcher>().mockResolvedValue(new Response(message, { status }))
  await expect(complete(fetcher, protocols[0]!.endpoint, question, new AbortController().signal)).rejects.toThrow(String(status))
  expect(fetcher).toHaveBeenCalledTimes(calls)
})

test('stream errors hide provider keys', async () => {
  const endpoint = { ...protocols[0]!.endpoint, key: 'secret-key' }
  const fetcher = vi.fn<Fetcher>().mockResolvedValue(sse('data: {"error":{"message":"secret-key denied"}}\n\n'))
  await expect(complete(fetcher, endpoint, question, new AbortController().signal)).rejects.toThrow('*** denied')
})

test('a `[DONE]` line after a Responses answer is not read as data', async () => {
  const endpoint = protocols.find((p) => p.endpoint.api === 'openai-responses')!.endpoint
  const body =
    'data: {"type":"response.output_text.delta","delta":"hi","error":null}\n\n' +
    'data: {"type":"response.completed"}\n\ndata: [DONE]\n\n'
  const fetcher = vi.fn<Fetcher>().mockResolvedValue(sse(body))
  await expect(complete(fetcher, endpoint, question, new AbortController().signal)).resolves.toBe('hi')
})
