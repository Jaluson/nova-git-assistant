// MCP over HTTP, for this computer only. A request has to carry the token, and none from a web page is taken.
import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { failure, respond, type Reply, type Service } from './protocol'

/** A commit message is the longest thing a client sends. */
const BODY_LIMIT = 1024 * 1024
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/

const digest = (text: string) => createHash('sha256').update(text).digest()

/** `token` is read at every request, so a new one takes over at once. */
export function createMcpServer(token: () => string | undefined, service: Service) {
  async function answer(req: IncomingMessage): Promise<Reply> {
    // A page that reaches 127.0.0.1 through a name of its own (DNS rebinding) shows that name here.
    if (!LOOPBACK.test(req.headers.host ?? '')) return failure(403, null, -32600, 'Forbidden host')
    const origin = req.headers.origin
    if (origin !== undefined && !LOOPBACK.test(URL.parse(origin)?.host ?? '')) return failure(403, null, -32600, 'Forbidden origin')
    const expected = token()
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (!expected || !given || !timingSafeEqual(digest(given), digest(expected))) return failure(401, null, -32600, 'Unauthorized')
    if (req.url !== '/mcp') return failure(404, null, -32600, 'Not found')
    if (req.method !== 'POST') return { status: 405 }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > BODY_LIMIT) return failure(413, null, -32600, 'Request too large')
      chunks.push(chunk)
    }
    let message: unknown
    try {
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return failure(400, null, -32700, 'Parse error')
    }
    const header = (name: string) => {
      const value = req.headers[name]
      return typeof value === 'string' ? value : undefined
    }
    return respond(message, header, service)
  }
  function send(res: ServerResponse, { status, body }: Reply) {
    res.writeHead(status, {
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(status === 405 && { allow: 'POST' }),
    })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  }
  return createServer((req, res) => {
    answer(req).then(
      (reply) => send(res, reply),
      () => send(res, failure(500, null, -32603, 'Internal error')),
    )
  })
}
