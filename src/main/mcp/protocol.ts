// The part of MCP a server with tools and nothing else needs, one JSON-RPC message at a time. Both ways clients talk
// are answered: revision 2026-07-28 (every request says who it is) and the earlier ones that start with `initialize`.

export type Tool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean }
}
export type Service = {
  info: { name: string; version: string }
  instructions: string
  /** The tools on offer now. */
  tools: () => Tool[]
  /** Undefined when there is no such tool; a tool that fails answers with `error`. */
  call: (name: string, args: unknown) => Promise<{ text: string; error?: boolean } | undefined>
}
export type Reply = { status: number; body?: unknown }

const MODERN = '2026-07-28'
/** Revisions that open with `initialize`, the newest first: it is offered to a client that asks for another one. */
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26']
const META = 'io.modelcontextprotocol/'

type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> }

/** `header` reads a header of the HTTP request by its lower-case name. */
export async function respond(message: unknown, header: (name: string) => string | undefined, service: Service): Promise<Reply> {
  const m = message as Message
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string')
    return failure(400, null, -32600, 'Invalid request')
  // A notification wants no answer.
  if (m.id === undefined) return { status: 202 }
  const id = m.id
  const params = m.params ?? {}
  const meta = (params._meta ?? {}) as Record<string, unknown>
  const version = meta[META + 'protocolVersion']
  const modern = version !== undefined
  if (modern) {
    if (version !== MODERN)
      return failure(400, id, -32022, 'Unsupported protocol version', { supported: [MODERN, ...LEGACY], requested: version })
    if (typeof meta[META + 'clientCapabilities'] !== 'object') return failure(400, id, -32602, 'Missing clientCapabilities')
    const named = m.method === 'tools/call' ? decoded(header('mcp-name')) === params.name : true
    if (header('mcp-protocol-version') !== version || header('mcp-method') !== m.method || !named)
      return failure(400, id, -32020, 'Header mismatch')
  }
  const result = (value: Record<string, unknown>): Reply => ({
    status: 200,
    body: {
      jsonrpc: '2.0',
      id,
      result: modern ? { resultType: 'complete', ...value, _meta: { [META + 'serverInfo']: service.info } } : value,
    },
  })
  // What the tools are depends on the settings, so no answer is to be kept.
  const fresh = modern ? { ttlMs: 0, cacheScope: 'private' } : {}
  const capabilities = { tools: {} }
  switch (m.method) {
    case 'initialize': {
      const asked = params.protocolVersion
      return result({
        protocolVersion: typeof asked === 'string' && LEGACY.includes(asked) ? asked : LEGACY[0],
        capabilities,
        serverInfo: service.info,
        instructions: service.instructions,
      })
    }
    case 'server/discover':
      return result({ supportedVersions: [MODERN], capabilities, instructions: service.instructions, ...fresh })
    case 'ping':
      return result({})
    case 'tools/list':
      return result({ tools: service.tools(), ...fresh })
    case 'tools/call': {
      const answer = typeof params.name === 'string' ? await service.call(params.name, params.arguments ?? {}) : undefined
      if (!answer) return failure(200, id, -32602, 'Unknown tool')
      return result({ content: [{ type: 'text', text: answer.text }], isError: !!answer.error })
    }
    default:
      return failure(modern ? 404 : 200, id, -32601, 'Method not found')
  }
}

export function failure(status: number, id: unknown, code: number, message: string, data?: unknown): Reply {
  return { status, body: { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined && { data }) } } }
}

/** A header value that is not plain ASCII comes as `=?base64?…?=`. */
function decoded(value: string | undefined) {
  const wrapped = /^=\?base64\?(.*)\?=$/.exec(value ?? '')
  return wrapped ? Buffer.from(wrapped[1]!, 'base64').toString('utf8') : value
}
