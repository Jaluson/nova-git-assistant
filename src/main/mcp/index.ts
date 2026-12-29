// The MCP server runs inside the app, only while the settings allow it.
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import { store } from '../context'
import { createMcpServer } from './http'
import { service } from './tools'

/** Fixed, so that a client set up once stays set up. */
const PORT = 47821
let server: Server | undefined
let error = ''
let last = Promise.resolve()

export const mcpState = () => ({ url: `http://127.0.0.1:${PORT}/mcp`, error })

const newToken = () =>
  store.update((v) => {
    v.mcpToken = randomBytes(32).toString('base64url')
  })

/** Clients set up with the old token are refused from here on. */
export const resetMcpToken = newToken

/** Starts or stops the server to match the settings; calls take effect one after another. */
export function syncMcp() {
  return (last = last.catch(() => undefined).then(apply))
}

async function apply() {
  if (!store.value.prefs.mcp) {
    server?.close()
    server?.closeAllConnections()
    server = undefined
    error = ''
    return
  }
  if (!store.value.mcpToken) await newToken()
  if (server) return
  const next = createMcpServer(() => store.value.mcpToken, service)
  await new Promise<void>((done) => {
    next.once('error', (e: NodeJS.ErrnoException) => {
      error = e.code === 'EADDRINUSE' ? `端口 ${PORT} 已被占用，MCP 服务没有启动` : e.message
      done()
    })
    next.listen(PORT, '127.0.0.1', () => {
      server = next
      error = ''
      done()
    })
  })
}
