export type Trailer = { key: string; value: string; name?: string; email?: string }
export type Block = { kind: 'p'; text: string } | { kind: 'list'; ordered: boolean; items: string[] }

const trailerLine = /^([A-Za-z][\w-]*):\s+(\S.*)$/
const bullet = /^\s{0,3}(?:([-*+])|(\d{1,3})[.)])\s+(.*)$/

/**
 * Splits a commit body into light Markdown blocks (paragraphs and lists) and git trailers
 * such as `Co-Authored-By: Name <mail>`. Trailers are only taken from the last paragraph,
 * and only when every line of it is a trailer, like `git interpret-trailers` does.
 */
export function parseMessage(body: string): { blocks: Block[]; trailers: Trailer[] } {
  const paragraphs = body
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^\n+|\s+$/g, ''))
    .filter(Boolean)
  let trailers: Trailer[] = []
  const last = paragraphs.at(-1)?.split('\n')
  if (last && last.every((l) => trailerLine.test(l))) {
    paragraphs.pop()
    trailers = last.map((l) => {
      const [, key, value] = trailerLine.exec(l)!
      const person = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(value)
      return person ? { key, value, name: person[1] || person[2], email: person[2] } : { key, value }
    })
  }
  const blocks: Block[] = []
  for (const paragraph of paragraphs) {
    let text: string[] = []
    const flush = () => {
      if (text.length) blocks.push({ kind: 'p', text: text.join('\n') })
      text = []
    }
    for (const line of paragraph.split('\n')) {
      const item = bullet.exec(line)
      const list = blocks.at(-1)
      if (item) {
        flush()
        const ordered = !item[1]
        if (list?.kind === 'list' && list.ordered === ordered && !text.length) list.items.push(item[3])
        else blocks.push({ kind: 'list', ordered, items: [item[3]] })
      } else if (!text.length && list?.kind === 'list' && /^\s+\S/.test(line)) {
        // An indented line continues the previous item.
        list.items[list.items.length - 1] += ' ' + line.trim()
      } else text.push(line)
    }
    flush()
    // Lists from separate paragraphs stay separate blocks.
    blocks.push({ kind: 'p', text: '' })
  }
  return { blocks: blocks.filter((b) => b.kind === 'list' || b.text), trailers }
}

/** Splits text on `code` spans: odd indexes are code. */
export const inlineCode = (text: string): string[] => text.split(/`([^`\n]+)`/)

/** Co-author style trailers that name a person. */
export const isPersonTrailer = (t: Trailer) =>
  !!t.email && /^(co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by|helped-by)$/i.test(t.key)

/* ------------------------------------------------------------------ writing --- */

/** Conventional Commits types offered as suggestions. */
export const COMMIT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'] as const

export type Conventional = {
  /** The subject follows `type(scope)!: description`. */
  valid: boolean
  type?: string
  scope?: string
  breaking: boolean
  description: string
}

const conventional = /^([A-Za-z]+)(?:\(([^()\r\n]*)\))?(!)?:(?:\s+(.*))?$/

/** First line of a message. */
export const subjectOf = (message: string) => message.replace(/\r\n?/g, '\n').split('\n', 1)[0]

/** Parses the subject line as a Conventional Commits header; `valid` is false for anything else. */
export function parseConventional(message: string): Conventional {
  const subject = subjectOf(message)
  const m = conventional.exec(subject)
  if (!m) return { valid: false, breaking: false, description: subject.trim() }
  return { valid: true, type: m[1], scope: m[2] || undefined, breaking: !!m[3], description: (m[4] ?? '').trim() }
}

export type LintCode = 'missingType' | 'unknownType' | 'emptyDescription' | 'trailingPeriod' | 'tooLong' | 'longish' | 'uppercaseType'
export type LintHint = { code: LintCode; level: 'info' | 'warn' | 'over' }

/** Subject length limits, as the summary counter of the commit form uses them. */
export const SUBJECT_WARN = 50
export const SUBJECT_MAX = 72

/** Format hints for the subject, in order of importance. An empty message has none (nothing to judge yet). */
export function lintMessage(message: string): LintHint[] {
  const subject = subjectOf(message)
  if (!subject.trim()) return []
  const hints: LintHint[] = []
  const c = parseConventional(message)
  if (!c.valid) hints.push({ code: 'missingType', level: 'info' })
  else {
    if (c.type !== c.type!.toLowerCase()) hints.push({ code: 'uppercaseType', level: 'warn' })
    else if (!(COMMIT_TYPES as readonly string[]).includes(c.type!)) hints.push({ code: 'unknownType', level: 'info' })
    if (!c.description) hints.push({ code: 'emptyDescription', level: 'warn' })
  }
  if (/[.。]$/.test(subject.trim())) hints.push({ code: 'trailingPeriod', level: 'info' })
  const length = [...subject].length
  if (length > SUBJECT_MAX) hints.push({ code: 'tooLong', level: 'over' })
  else if (length > SUBJECT_WARN) hints.push({ code: 'longish', level: 'warn' })
  return hints
}

/** Replaces or sets the `type:` prefix of the subject, keeping scope, breaking mark and the rest of the message. */
export function applyType(message: string, type: string): string {
  const text = message.replace(/\r\n?/g, '\n')
  const nl = text.indexOf('\n')
  const subject = nl < 0 ? text : text.slice(0, nl)
  const rest = nl < 0 ? '' : text.slice(nl)
  const m = conventional.exec(subject)
  const head = m ? `${type}${m[2] != null ? `(${m[2]})` : ''}${m[3] ?? ''}: ${m[4] ?? ''}` : `${type}: ${subject}`
  return head + rest
}

/** Types that fit the changed paths, most likely first; empty when nothing stands out. */
export function suggestTypes(paths: readonly string[]): string[] {
  if (!paths.length) return []
  const all = (re: RegExp) => paths.every((p) => re.test(p))
  if (all(/\.(md|mdx|txt|rst)$|(^|\/)docs?\//i)) return ['docs']
  if (all(/(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/i)) return ['test']
  if (all(/(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|\.gitignore|\.editorconfig|tsconfig[^/]*\.json)$/i)) return ['chore', 'build']
  if (all(/(^|\/)\.github\/|(^|\/)(ci|\.gitlab-ci)[^/]*\.ya?ml$/i)) return ['ci']
  if (all(/\.(css|scss|less)$/i)) return ['style', 'feat']
  return ['feat', 'fix']
}

export type Person = { name: string; email?: string }

/** The `Co-authored-by` line for a person; without a known email it names only the person. */
export const coAuthorLine = ({ name, email }: Person) => `Co-authored-by: ${name.trim()}${email?.trim() ? ` <${email.trim()}>` : ''}`

const sameKey = (p: { name?: string; email?: string }) => (p.email ? p.email.toLowerCase() : (p.name ?? '').trim().toLowerCase())

/** People already named by Co-authored-by trailers of the message. */
export function coAuthorsOf(message: string): Person[] {
  const found: Person[] = []
  for (const line of message.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^co-authored-by:\s*(.*?)\s*(?:<([^<>\s]+@[^<>\s]+)>)?\s*$/i.exec(line)
    if (m?.[1] || m?.[2]) found.push({ name: m[1] || m[2], email: m[2] })
  }
  return found
}

/**
 * Appends a Co-authored-by trailer. Joins the message's trailer block when it ends with one, otherwise starts one after a
 * blank line. Returns the message unchanged when the person is already a co-author (same email, or same name when
 * either side has no email).
 */
export function addCoAuthor(message: string, person: Person): string {
  const text = message.replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  const key = sameKey(person)
  const name = person.name.trim().toLowerCase()
  if (
    coAuthorsOf(text).some(
      (p) => sameKey(p) === key || (!(p.email && person.email) && p.name.trim().toLowerCase() === name),
    )
  )
    return message
  const line = coAuthorLine(person)
  if (!text) return `\n\n${line}`
  const paragraphs = text.split(/\n\s*\n/)
  const last = paragraphs.length > 1 ? paragraphs.at(-1)!.split('\n') : []
  const inTrailers = last.length > 0 && last.every((l) => trailerLine.test(l))
  return text + (inTrailers ? '\n' : '\n\n') + line
}

/** Distinct authors (by name, case-insensitive) in the order given, at most `limit`; blank names are dropped. */
export function distinctAuthors(commits: readonly { author: string }[], limit = 30): Person[] {
  const seen = new Set<string>()
  const out: Person[] = []
  for (const { author } of commits) {
    const name = author.trim()
    const k = name.toLowerCase()
    if (!name || seen.has(k)) continue
    seen.add(k)
    out.push({ name })
    if (out.length >= limit) break
  }
  return out
}
