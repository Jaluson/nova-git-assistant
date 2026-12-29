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

const path = z.string().min(1).max(4096)
const hash = z.string().regex(/^[0-9a-fA-F]{4,64}$/)
/** A branch, tag or commit as the page names it; never something Git could read as an option. */
const rev = z.string().min(1).max(1024).regex(/^[^-]/)
/** Only puts together what would be sent: nothing leaves this computer. */
const dry = z.boolean().optional()
/** The most commits one `arrange` looks at. */
export const ARRANGE_LIMIT = 30

/** What `explain` is asked about: a whole commit, or one file as the diff view shows it. */
export const explainTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('commit'), hash }),
  z.object({ kind: z.literal('file'), path, side: z.enum(['work', 'index', 'commit']), hash: hash.optional() }),
])
export type ExplainTarget = z.infer<typeof explainTarget>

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
  z.object({ op: z.literal('commit'), repo: id, amend: z.boolean(), lint: z.boolean(), job: id, dry }),
  z.object({ op: z.literal('explain'), repo: id, target: explainTarget, job: id, dry }),
  /** Looks for problems in what a commit would take in. */
  z.object({ op: z.literal('review'), repo: id, amend: z.boolean(), job: id, dry }),
  /** Suggests how to merge one conflict of a file, counted in file order; `fingerprint` names the file the page read. */
  z.object({ op: z.literal('resolve'), repo: id, path, fingerprint: z.string().max(200), block: z.number().int().min(0), job: id, dry }),
  /** Explains why something failed, from the text of its log entry. */
  z.object({ op: z.literal('diagnose'), error: z.string().min(1).max(20_000), job: id, dry }),
  /** Writes up what `head` adds since it split from `base`. */
  z.object({ op: z.literal('summary'), repo: id, base: rev, head: rev, style: z.enum(['pr', 'changelog']), job: id, dry }),
  /** Suggests how to divide the files of one commit into several commits. */
  z.object({ op: z.literal('split'), repo: id, hash, job: id, dry }),
  /** Suggests what to reword and what to fold together in a run of commits, named oldest first. */
  z.object({ op: z.literal('arrange'), repo: id, hashes: z.array(hash).min(2).max(ARRANGE_LIMIT), job: id, dry }),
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
/** How far a job is: reading the changes, waiting for the model, receiving its answer. */
export type AiPhase = 'reading' | 'waiting' | 'writing'
/** Sent to the page while a job runs. `text` is the whole answer so far, not the last piece of it. */
export type AiProgress = { job: string; phase: AiPhase; text?: string; sent?: AiSent }
export type AiReply = {
  state: AiState
  found?: AiFound[]
  /** After `test`: how many models the provider listed. */
  tested?: number
  draft?: { message: string; truncated: boolean }
  /** After `explain`, `review`, `diagnose` and `summary`. */
  answer?: { text: string; truncated: boolean }
  /** After `resolve`: the lines that would replace the conflict, and why. */
  merge?: { text: string; reason: string }
  /** After `split`: the new commits, oldest first; empty when one commit is right. */
  groups?: { message: string; files: string[] }[]
  /** After `arrange`: the commits in their new order; empty when nothing should change. */
  plan?: { hash: string; action: 'pick' | 'reword' | 'squash' | 'fixup'; message?: string }[]
  /** Why `split` or `arrange` suggest what they do. */
  reason?: string
  /** After `preview`, and after any request made `dry`. */
  preview?: AiSent & { prompt: string }
  /** A request that needs a model, with no usable provider and model: the page opens the settings. */
  needsSetup?: boolean
}
