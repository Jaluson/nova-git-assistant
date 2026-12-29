// The messages between the page and the main process about AI providers. Keys go in, never out.
import { z } from 'zod'

/** The wire formats spoken over HTTP. */
export const httpApi = z.enum(['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'])
export type HttpApi = z.infer<typeof httpApi>
/** `codex-cli` runs the Codex program of this computer, which signs in by itself. */
export const aiApi = z.enum([...httpApi.options, 'codex-cli'])
export type AiApi = z.infer<typeof aiApi>

/** How much a model is asked to reason; none means its own default. */
export const effort = z.enum(['off', 'low', 'medium', 'high', 'xhigh', 'max'])
export type Effort = z.infer<typeof effort>

const id = z.string().min(1).max(200)
const model = z.string().trim().min(1).max(200)
export const baseUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    const url = URL.parse(v)
    return !!url && /^https?:$/.test(url.protocol) && !url.username && !url.password
  })
export const apiKey = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .regex(/^[\x21-\x7e]+$/)

/** A provider typed in by hand. */
export const providerForm = z.object({
  name: z.string().trim().min(1).max(80),
  api: httpApi,
  baseUrl,
  key: apiKey.optional(),
  models: z.array(model).max(500),
})
export type ProviderForm = z.infer<typeof providerForm>

export const aiRequest = z.discriminatedUnion('op', [
  z.object({ op: z.literal('state') }),
  /** Looks for subscriptions and configurations on this computer. Only ever on the user's click. */
  z.object({ op: z.literal('scan') }),
  /** Adds entries of a scan, named by their id; what they hold is read again by the main process. */
  z.object({ op: z.literal('import'), ids: z.array(id).min(1).max(100) }),
  z.object({ op: z.literal('add'), provider: providerForm }),
  /** Signs in to ChatGPT in the user's browser; `job` names the wait, for `cancel`. */
  z.object({ op: z.literal('signin'), job: id }),
  z.object({ op: z.literal('remove'), id }),
  /** Reads the provider's model list, which also shows that it answers. */
  z.object({ op: z.literal('test'), id }),
  /** Which provider and model write commit messages. An empty model is the program's own default (codex-cli). */
  z.object({ op: z.literal('use'), provider: id, model: z.string().trim().max(200), effort: effort.optional() }),
  /** Writes a commit message from the staged changes of a repository. `job` names it, for `cancel`. */
  z.object({ op: z.literal('commit'), repo: id, amend: z.boolean(), lint: z.boolean(), job: id }),
  /** What `commit` would send, put together without sending anything. */
  z.object({ op: z.literal('preview'), repo: id, amend: z.boolean(), lint: z.boolean() }),
  z.object({ op: z.literal('cancel'), job: id }),
])
export type AiRequest = z.infer<typeof aiRequest>

/** A provider as the page sees it. `key` says where its key comes from. */
export type AiProvider = {
  id: string
  name: string
  api: AiApi
  baseUrl?: string
  models: string[]
  /** The reasoning choices a model lists for itself, where the service says. */
  efforts?: Record<string, Effort[]>
  key: 'stored' | 'env' | 'none' | 'cli' | 'chatgpt'
  keyEnv?: string
  /** Who is signed in, for a ChatGPT sign-in. */
  account?: string
}
export type AiState = { providers: AiProvider[]; use?: { provider: string; model: string; effort?: Effort }; warning?: string }
/** One thing a scan found. `from` is where it was read. */
export type AiFound = {
  id: string
  name: string
  from: string
  address?: string
  models: number
  status: 'ready' | 'added' | 'unsupported'
  /** Why it cannot be added. */
  reason?: string
}
/** What a request carries. `hidden` counts the files whose content is left out. */
export type AiSent = { provider: string; model: string; files: number; hidden: number; truncated: boolean }
/** How far a `commit` job is: reading the changes, waiting for the model, receiving its answer. */
export type AiPhase = 'reading' | 'waiting' | 'writing'
/** Sent to the page while a `commit` job runs. `text` is the whole answer so far, not the last piece of it. */
export type AiProgress = { job: string; phase: AiPhase; text?: string; sent?: AiSent }
export type AiReply = {
  state: AiState
  found?: AiFound[]
  /** After `test`: how many models the provider listed. */
  tested?: number
  draft?: { message: string; truncated: boolean }
  /** After `preview`. */
  preview?: AiSent & { prompt: string }
  /** `commit` or `preview` with no usable provider and model: the page opens the settings. */
  needsSetup?: boolean
}
