// The AI providers, and what they are asked. Keys and tokens stay on this side.
import { join } from 'node:path'
import { app, net, safeStorage, shell } from 'electron'
import { aiRequest, type AiPhase, type AiReply, type AiRequest, type AiSent, type Effort } from '../../shared/ai'
import type { Conflict, Detail } from '../../shared/ipc'
import { route, vendorAt } from '../../shared/aiVendors'
import { pool } from '../../shared/batch'
import { CHATGPT_API, refresh, revoke, type Session, signIn, SignInError } from '../ai/chatgpt'
import { codexComplete, codexModels, codexSignedIn, locateCodex } from '../ai/codex'
import { commitPrompt, tidy } from '../ai/commit'
import { AiConfig, type StoredProvider } from '../ai/config'
import { describe, discover } from '../ai/discover'
import { complete, type Endpoint, type Fetcher, listModels } from '../ai/http'
import {
  arrangePrompt,
  diagnosePrompt,
  explainPrompt,
  mergePrompt,
  parseArrange,
  parseMerge,
  parseSplit,
  plain,
  reviewPrompt,
  scrub,
  splitPrompt,
  summaryPrompt,
} from '../ai/prompts'
import { repository, store, win } from '../context'
import { unsent } from '../git'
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

type Use = { provider: StoredProvider; model: string; effort?: Effort | undefined }
/** The provider and model to ask, or undefined when the settings do not name usable ones. */
function chosenUse(): Use | undefined {
  const use = config.use
  const provider = use && config.find(use.provider)
  if (!use || !provider || (provider.api !== 'codex-cli' && !use.model)) return undefined
  return { provider, model: use.model, effort: use.effort }
}

/** Tells the page how far a job is; false once the job is over or there is no page. */
function reporter(name: string, signal: AbortSignal) {
  return (phase: AiPhase, sent?: AiSent, text?: string) => {
    if (jobs.get(name)?.signal !== signal || signal.aborted || win.isDestroyed() || win.webContents.isDestroyed()) return false
    try {
      win.webContents.send('ai-progress', { job: name, phase, ...(text !== undefined && { text }), ...(sent && { sent }) })
      return true
    } catch {
      return false
    }
  }
}

/**
 * Asks once per provider before anything is sent to it. `more` covers more than what is being committed; who agreed
 * to that has agreed to the rest.
 */
async function consent({ provider }: Use, more: boolean) {
  if (provider.agreedMore || (!more && provider.agreed)) return
  const to = provider.baseUrl ?? 'Codex → ChatGPT'
  const note = vendorAt(provider.baseUrl)?.note
  const what = more
    ? '会发送你让 AI 处理的内容：文件差异或冲突片段、文件名、提交说明或错误信息；密钥和锁文件的内容不会发送。'
    : '只发送要提交的改动、文件名和最近几条提交标题；密钥和锁文件的内容不会发送。'
  const detail = [provider.name, to, what, ...(note ? [note] : [])]
  await confirm(win, more ? '把这些内容发给这个 AI 供应商？' : '把要提交的改动发给这个 AI 供应商？', detail.join('\n'))
  await config.agree(provider.id, more)
}

/** Sends one question and returns the whole answer, telling the page about it as it arrives. */
async function answerTo(
  { provider: chosen, model, effort }: Use,
  { system, prompt }: { system: string; prompt: string },
  sent: AiSent,
  signal: AbortSignal,
  sendProgress: ReturnType<typeof reporter>,
): Promise<string> {
  signal.throwIfAborted()
  // Counted from here: the time the user spends on the question above is not the provider's.
  const deep = effort === 'high' || effort === 'xhigh' || effort === 'max'
  const late = AbortSignal.timeout(deep ? DEEP_TIMEOUT : TIMEOUT)
  const limit = AbortSignal.any([signal, late])
  let rawAnswer = ''
  let sentText = ''
  let lastPhase: AiPhase = 'reading'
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
        ? await codexComplete(codexProgram(), model, effort, `${system}\n\n${prompt}`, limit)
        : await (async () => {
            const to = await endpoint(chosen)
            return complete(
              fetcher,
              { ...to, ...route(to.api, to.baseUrl, model) },
              { model, system, prompt, effort },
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
  return answer
}

const chinese = () => store.value.prefs.primaryLang === 'zh'

/** What one feature asks the model, and how its answer becomes the reply. */
type Ask = {
  system: string
  prompt: string
  files: number
  hidden: number
  truncated: boolean
  /** Sends more than what is being committed, which has to be agreed to on its own. */
  more: boolean
  reply: (answer: string) => Omit<AiReply, 'state'>
}

/** The way every request goes. A `dry` one stops before anything is sent and tells what would have been. */
async function asked(
  a: { job: string; dry?: boolean | undefined },
  signal: AbortSignal,
  prepare: () => Promise<Ask>,
): Promise<AiReply> {
  const use = chosenUse()
  if (!use) return { state: config.state(), needsSetup: true }
  const sendProgress = reporter(a.job, signal)
  sendProgress('reading')
  const { system, prompt, more, reply, ...counts } = await prepare()
  const sent: AiSent = { provider: use.provider.name, model: use.model, ...counts }
  if (a.dry) return { state: config.state(), preview: { ...sent, prompt: `${system}\n\n${prompt}` } }
  await consent(use, more)
  const answer = await answerTo(use, { system, prompt }, sent, signal, sendProgress)
  return { state: config.state(), ...reply(answer) }
}

/** How many files changed, and how many of them are sent by name only. */
function counted(names: string, diff: string) {
  const files = names.split(/\r?\n/).filter(Boolean).length
  return { files, hidden: Math.max(0, files - (diff.match(/^diff --git /gm)?.length ?? 0)) }
}

const answerText = (truncated: boolean) => (answer: string) => ({ answer: { text: plain(answer), truncated } })

async function stagedOf(a: { repo: string; amend: boolean }, signal: AbortSignal) {
  const staged = await service(a.repo, signal).staged(repository(a.repo).path, a.amend)
  if (!staged.files) throw Error('没有可提交的更改')
  return staged
}

async function commitAsk(a: { repo: string; amend: boolean; lint: boolean }, signal: AbortSignal): Promise<Ask> {
  const staged = await stagedOf(a, signal)
  const { system, prompt, truncated } = commitPrompt(staged, { lint: a.lint, chinese: chinese() })
  const reply = (answer: string) => ({ draft: { message: tidy(answer), truncated } })
  return { system, prompt, truncated, ...counted(staged.files, staged.diff), more: false, reply }
}

async function reviewAsk(a: Extract<AiRequest, { op: 'review' }>, signal: AbortSignal): Promise<Ask> {
  const staged = await stagedOf(a, signal)
  const { system, prompt, truncated } = reviewPrompt(staged, chinese())
  return { system, prompt, truncated, ...counted(staged.files, staged.diff), more: false, reply: answerText(truncated) }
}

/** What an explanation is written from. */
async function explained(a: Extract<AiRequest, { op: 'explain' }>, signal: AbortSignal) {
  const git = service(a.repo, signal)
  const { path: cwd } = repository(a.repo)
  const { target } = a
  if (target.kind === 'commit') return git.committed(cwd, target.hash)
  if (unsent(target.path)) throw Error('这类文件可能含有密钥，内容不发送给 AI')
  const { path, side, hash } = target
  const diff = (await git.execute(cwd, { op: 'diff', path, side, ...(hash && { hash }) })) as string
  return { files: path, diff }
}

async function explainAsk(a: Extract<AiRequest, { op: 'explain' }>, signal: AbortSignal): Promise<Ask> {
  const input = await explained(a, signal)
  if (!input.files || !input.diff.trim()) throw Error('没有可解释的改动')
  const { system, prompt, truncated } = explainPrompt(input, chinese())
  return { system, prompt, truncated, ...counted(input.files, input.diff), more: true, reply: answerText(truncated) }
}

async function resolveAsk(a: Extract<AiRequest, { op: 'resolve' }>, signal: AbortSignal): Promise<Ask> {
  if (unsent(a.path)) throw Error('这类文件可能含有密钥，内容不发送给 AI')
  const conflict = (await service(a.repo, signal).execute(repository(a.repo).path, { op: 'conflict', path: a.path })) as Conflict
  if (conflict.kind !== 'text' || conflict.fingerprint !== a.fingerprint) throw Error('文件在读取后变了，请重新打开再试')
  const { segments } = conflict
  const places = segments.flatMap((s, i) => (s.kind === 'conflict' ? [i] : []))
  const at = places[a.block]
  const block = at === undefined ? undefined : segments[at]
  if (at === undefined || block?.kind !== 'conflict') throw Error('文件在读取后变了，请重新打开再试')
  const around = (s: (typeof segments)[number] | undefined) => (s?.kind === 'same' ? s.text : '')
  const { system, prompt } = mergePrompt(
    { path: a.path, before: around(segments[at - 1]), base: block.base, ours: block.ours, theirs: block.theirs, after: around(segments[at + 1]) },
    chinese(),
  )
  const reply = (answer: string) => ({ merge: parseMerge(answer, block.ours, block.theirs) })
  return { system, prompt, truncated: false, files: 1, hidden: 0, more: true, reply }
}

async function diagnoseAsk(a: Extract<AiRequest, { op: 'diagnose' }>): Promise<Ask> {
  const places = { home: app.getPath('home'), repos: store.value.repos.map((r) => r.path) }
  const { system, prompt, truncated } = diagnosePrompt(scrub(a.error, places), chinese())
  return { system, prompt, truncated, files: 0, hidden: 0, more: true, reply: answerText(truncated) }
}

async function summaryAsk(a: Extract<AiRequest, { op: 'summary' }>, signal: AbortSignal): Promise<Ask> {
  const input = await service(a.repo, signal).added(repository(a.repo).path, a.base, a.head)
  if (!input.files) throw Error('没有可总结的改动')
  const { system, prompt, truncated } = summaryPrompt(input, a.style, chinese())
  return { system, prompt, truncated, ...counted(input.files, input.diff), more: true, reply: answerText(truncated) }
}

async function splitAsk(a: Extract<AiRequest, { op: 'split' }>, signal: AbortSignal): Promise<Ask> {
  const git = service(a.repo, signal)
  const { path: cwd } = repository(a.repo)
  // The paths as the dialog lists them.
  const detail = (await git.execute(cwd, { op: 'detail', hash: a.hash })) as Detail
  const files = detail.files.map((f) => f.path)
  if (files.length < 2) throw Error('只改了一个文件，没法按文件拆分')
  const { diff, message } = await git.committed(cwd, a.hash)
  const { system, prompt, truncated } = splitPrompt({ files, diff, message }, chinese())
  const reply = (answer: string) => parseSplit(answer, files)
  return { system, prompt, truncated, ...counted(files.join('\n'), diff), more: true, reply }
}

async function arrangeAsk(a: Extract<AiRequest, { op: 'arrange' }>, signal: AbortSignal): Promise<Ask> {
  const git = service(a.repo, signal)
  const { path: cwd } = repository(a.repo)
  const commits = await pool(a.hashes, 4, async (hash) => ({ hash, ...(await git.committed(cwd, hash)) }))
  const { system, prompt, truncated } = arrangePrompt(commits, chinese())
  const counts = counted(commits.map((c) => c.files).join('\n'), commits.map((c) => c.diff).join('\n'))
  const reply = (answer: string) => parseArrange(answer, a.hashes)
  return { system, prompt, truncated, ...counts, more: true, reply }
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
      return job(a.job, (signal) => asked(a, signal, () => commitAsk(a, signal)))
    case 'review':
      return job(a.job, (signal) => asked(a, signal, () => reviewAsk(a, signal)))
    case 'explain':
      return job(a.job, (signal) => asked(a, signal, () => explainAsk(a, signal)))
    case 'resolve':
      return job(a.job, (signal) => asked(a, signal, () => resolveAsk(a, signal)))
    case 'diagnose':
      return job(a.job, (signal) => asked(a, signal, () => diagnoseAsk(a)))
    case 'summary':
      return job(a.job, (signal) => asked(a, signal, () => summaryAsk(a, signal)))
    case 'split':
      return job(a.job, (signal) => asked(a, signal, () => splitAsk(a, signal)))
    case 'arrange':
      return job(a.job, (signal) => asked(a, signal, () => arrangeAsk(a, signal)))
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
