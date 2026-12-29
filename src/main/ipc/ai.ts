// The AI providers, for the settings page and the commit form. Keys and tokens stay on this side.
import { join } from 'node:path'
import { app, net, safeStorage, shell } from 'electron'
import { aiRequest, type AiReply, type AiRequest, type AiSent } from '../../shared/ai'
import { route, vendorAt } from '../../shared/aiVendors'
import { CHATGPT_API, refresh, revoke, type Session, signIn, SignInError } from '../ai/chatgpt'
import { codexComplete, codexModels, codexSignedIn, locateCodex } from '../ai/codex'
import { commitPrompt, tidy } from '../ai/commit'
import { AiConfig, type StoredProvider } from '../ai/config'
import { describe, discover } from '../ai/discover'
import { complete, type Endpoint, type Fetcher, listModels } from '../ai/http'
import { repository, store, win } from '../context'
import type { Staged } from '../git'
import { confirm } from '../platform'
import { service } from '../repositories'
import { handle } from './channel'

/** The longest one answer is waited for, and the longest a sign-in may take in the browser. */
const TIMEOUT = 180_000
/** Deep reasoning takes longer. */
const DEEP_TIMEOUT = 600_000
const SIGN_IN_TIMEOUT = 300_000
const fetcher: Fetcher = (url, init) => net.fetch(url, init)
/** Commit messages being written and sign-ins being waited for, by the page's name for each. */
const jobs = new Map<string, AbortController>()
/** Refreshes under way: a refresh token works once, so two must never run side by side. */
const refreshing = new Map<string, Promise<Session>>()
let config: AiConfig

function current(provider: StoredProvider): Promise<Session> {
  const running = refreshing.get(provider.id)
  if (running) return running
  const session = config.session(provider)
  if (session.expires - Date.now() > 60_000) return Promise.resolve(session)
  // Not tied to a job's cancel: a refresh that is cut off could lose the only token that still works.
  const next = refresh(fetcher, session, AbortSignal.timeout(30_000))
    .then(async (s) => {
      await config.keep(provider.id, s)
      return s
    })
    .finally(() => refreshing.delete(provider.id))
  refreshing.set(provider.id, next)
  return next
}
async function endpoint(p: StoredProvider): Promise<Endpoint> {
  // The tokens of a sign-in go to OpenAI alone, whatever the file says.
  if (p.signIn) return { api: 'openai-responses', baseUrl: CHATGPT_API, key: (await current(p)).access }
  if (p.api === 'codex-cli' || !p.baseUrl) throw Error('这个供应商没有接口地址')
  return { api: p.api, baseUrl: p.baseUrl, key: config.key(p), modelsUrl: vendorAt(p.baseUrl)?.modelsUrl }
}
const codexProgram = () => {
  const program = locateCodex()
  if (!program) throw Error('找不到 Codex 程序，请确认它在 PATH 中')
  return program
}
function provider(id: string) {
  const found = config.find(id)
  if (!found) throw Error('供应商已删除')
  return found
}
async function refreshModels(p: StoredProvider) {
  if (p.api === 'codex-cli') {
    const program = codexProgram()
    const signal = AbortSignal.timeout(30_000)
    if (!(await codexSignedIn(program, signal))) throw Error('尚未登录，请先运行 codex login')
    // An older Codex has no such command: the models it was added with stay.
    const list = await codexModels(program, signal).catch(() => undefined)
    if (list?.models.length) await config.setModels(p.id, list.models, list.efforts)
    return list?.models.length ?? p.models.length
  }
  const models = await listModels(fetcher, await endpoint(p), AbortSignal.timeout(30_000))
  // A relay without a list keeps the models it was added with.
  if (models.length) await config.setModels(p.id, models)
  return models.length
}
/** Reads the lists of providers just added. One that cannot be read now is read again on request. */
async function readNewLists(ids: string[]) {
  const lacking = ids.map(provider).filter((p) => p.api === 'codex-cli' || !p.models.length)
  await Promise.all(lacking.map((p) => refreshModels(p).catch(() => undefined)))
}

/** Runs `fn` as a job the page can cancel. */
async function job<T>(name: string, fn: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  jobs.set(name, controller)
  try {
    return await fn(controller.signal)
  } finally {
    if (jobs.get(name) === controller) jobs.delete(name)
  }
}

async function signInToChatGpt(signal: AbortSignal) {
  const { hostId, clientId } = await config.chatgpt()
  const late = AbortSignal.timeout(SIGN_IN_TIMEOUT)
  let session: Session
  try {
    session = await signIn({
      fetcher,
      open: (url) => shell.openExternal(url),
      hostId,
      clientId,
      signal: AbortSignal.any([signal, late]),
    })
  } catch (e) {
    if (e instanceof SignInError && e.forget) await config.forgetClient()
    if (late.aborted && !signal.aborted) throw Error('登录超时，请重试', { cause: e })
    throw e
  }
  const id = await config.signedIn(session)
  // The sign-in stands even if the list cannot be read now; "Test" reads it again.
  await refreshModels(provider(id)).catch(() => undefined)
}

function sentInfo(chosen: StoredProvider, model: string, staged: Staged, truncated: boolean): AiSent {
  const files = staged.files.split(/\r?\n/).filter(Boolean).length
  const included = staged.diff.match(/^diff --git /gm)?.length ?? 0
  return { provider: chosen.name, model, files, hidden: Math.max(0, files - included), truncated }
}

async function writeMessage(a: Extract<AiRequest, { op: 'commit' }>, name: string, signal: AbortSignal): Promise<AiReply> {
  const use = config.use
  const chosen = use && config.find(use.provider)
  if (!use || !chosen || (chosen.api !== 'codex-cli' && !use.model)) return { state: config.state(), needsSetup: true }
  const sendProgress = (phase: 'reading' | 'waiting' | 'writing', sent?: AiSent, text?: string) => {
    if (jobs.get(name)?.signal !== signal || signal.aborted || win.isDestroyed() || win.webContents.isDestroyed()) return false
    try {
      win.webContents.send('ai-progress', { job: name, phase, ...(text !== undefined && { text }), ...(sent && { sent }) })
      return true
    } catch {
      return false
    }
  }
  sendProgress('reading')
  const staged = await service(a.repo, signal).staged(repository(a.repo).path, a.amend)
  if (!staged.files) throw Error('没有可提交的更改')
  if (!chosen.agreed) {
    const to = chosen.baseUrl ?? 'Codex → ChatGPT'
    const note = vendorAt(chosen.baseUrl)?.note
    const detail = [chosen.name, to, '只发送要提交的改动、文件名和最近几条提交标题；密钥和锁文件的内容不会发送。', ...(note ? [note] : [])]
    await confirm(win, '把要提交的改动发给这个 AI 供应商？', detail.join('\n'))
    await config.agree(chosen.id)
  }
  const lang = store.value.prefs.primaryLang
  const { system, prompt, truncated } = commitPrompt(staged, { lint: a.lint, chinese: lang === 'zh' })
  const sent = sentInfo(chosen, use.model, staged, truncated)
  signal.throwIfAborted()
  // Counted from here: the time the user spends on the question above is not the provider's.
  const deep = use.effort === 'high' || use.effort === 'xhigh' || use.effort === 'max'
  const late = AbortSignal.timeout(deep ? DEEP_TIMEOUT : TIMEOUT)
  const limit = AbortSignal.any([signal, late])
  let rawAnswer = ''
  let sentText = ''
  let lastPhase: 'reading' | 'waiting' | 'writing' = 'reading'
  let timer: ReturnType<typeof setTimeout> | undefined
  const filtered = () => {
    let text = rawAnswer.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
    const lower = text.toLowerCase()
    const partial = ['<think', '<thin', '<thi', '<th', '<t', '<'].find((tag) => lower.endsWith(tag))
    if (partial) text = text.slice(0, -partial.length)
    return Array.from(text).slice(0, 16_000).join('')
  }
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = undefined
    const text = filtered()
    if (lastPhase !== 'writing' || text !== sentText) {
      if (sendProgress('writing', sent, text)) {
        lastPhase = 'writing'
        sentText = text
      }
    }
  }
  const onDelta = (delta: string) => {
    rawAnswer += delta
    if (!timer) timer = setTimeout(flush, 60)
  }
  if (sendProgress('waiting', sent)) lastPhase = 'waiting'
  let answer: string
  try {
    answer =
      chosen.api === 'codex-cli'
        ? await codexComplete(codexProgram(), use.model, use.effort, `${system}\n\n${prompt}`, limit)
        : await (async () => {
            const to = await endpoint(chosen)
            return complete(
              fetcher,
              { ...to, ...route(to.api, to.baseUrl, use.model) },
              { model: use.model, system, prompt, effort: use.effort },
              limit,
              onDelta,
            )
          })()
  } catch (e) {
    // What had not been sent on yet, so that the unfinished draft is all that came.
    if (chosen.api !== 'codex-cli' && rawAnswer) flush()
    if (late.aborted && !signal.aborted) throw Error('等待 AI 供应商超时', { cause: e })
    throw e
  } finally {
    if (timer) clearTimeout(timer)
    timer = undefined
  }
  if (chosen.api === 'codex-cli') sendProgress('writing', sent)
  else flush()
  return { state: config.state(), draft: { message: tidy(answer), truncated } }
}

async function previewMessage(a: Extract<AiRequest, { op: 'preview' }>): Promise<AiReply> {
  const use = config.use
  const chosen = use && config.find(use.provider)
  if (!use || !chosen || (chosen.api !== 'codex-cli' && !use.model)) return { state: config.state(), needsSetup: true }
  const staged = await service(a.repo, new AbortController().signal).staged(repository(a.repo).path, a.amend)
  if (!staged.files) throw Error('没有可提交的更改')
  const lang = store.value.prefs.primaryLang
  const { system, prompt, truncated } = commitPrompt(staged, { lint: a.lint, chinese: lang === 'zh' })
  return {
    state: config.state(),
    preview: { ...sentInfo(chosen, use.model, staged, truncated), prompt: `${system}\n\n${prompt}` },
  }
}

async function ai(a: AiRequest): Promise<AiReply> {
  await config.load()
  const state = (more: Omit<AiReply, 'state'> = {}): AiReply => ({ state: config.state(), ...more })
  switch (a.op) {
    case 'state':
      return state()
    case 'scan': {
      const found = await discover(fetcher, AbortSignal.timeout(15_000))
      return state({ found: found.map((c) => describe(c, config.providers)) })
    }
    case 'import': {
      // Read again rather than kept from the scan, so no key waits in memory and the page only names entries.
      const found = await discover(fetcher, AbortSignal.timeout(15_000))
      const wanted = found.filter((c) => a.ids.includes(c.id) && describe(c, config.providers).status === 'ready')
      if (!wanted.length) throw Error('没有可以添加的条目，请重新扫描')
      await readNewLists(await config.add(wanted.map((c) => c.provider!)))
      return state({ found: found.map((c) => describe(c, config.providers)) })
    }
    case 'add':
      await readNewLists(await config.add([a.provider]))
      return state()
    case 'signin':
      await job(a.job, signInToChatGpt)
      return state()
    case 'remove': {
      const old = config.find(a.id)
      if (old?.signIn) await revoke(fetcher, config.session(old), AbortSignal.timeout(10_000)).catch(() => undefined)
      await config.remove(a.id)
      return state()
    }
    case 'use':
      await config.setUse(a.provider, a.model, a.effort)
      return state()
    case 'test':
      return state({ tested: await refreshModels(provider(a.id)) })
    case 'commit':
      return job(a.job, (signal) => writeMessage(a, a.job, signal))
    case 'preview':
      return previewMessage(a)
    case 'cancel':
      jobs.get(a.job)?.abort()
      return state()
  }
}

export function registerAi() {
  config = new AiConfig(join(app.getPath('userData'), 'ai.json'), safeStorage)
  handle('ai', async (raw) => {
    const a = aiRequest.safeParse(raw)
    if (!a.success) throw Error('无效 AI 请求')
    return ai(a.data)
  })
}
