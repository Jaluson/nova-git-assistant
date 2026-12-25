import type { Status } from '@shared/ipc'
import type { Vars } from '@shared/i18n'

/** Whether a commit made now would include this change. */
export const isStaged = (c: Status['changes'][number]) => !c.conflict && c.x !== '.' && c.x !== '?'

export type RefKind = 'head' | 'local' | 'remote' | 'tag'
export type Ref = { kind: RefKind; name: string }

/** Splits `%D` decoration output ("HEAD -> main, origin/main, tag: v1") into typed refs. */
export function parseRefs(refs: string, remotes: string[] = []): Ref[] {
  const result: Ref[] = []
  for (const part of refs.split(', ')) {
    const text = part.trim()
    if (!text) continue
    if (text === 'HEAD') result.push({ kind: 'head', name: 'HEAD' })
    else if (text.startsWith('HEAD -> ')) {
      result.push({ kind: 'head', name: 'HEAD' }, { kind: 'local', name: text.slice(8) })
    } else if (text.startsWith('tag: ')) result.push({ kind: 'tag', name: text.slice(5) })
    else if (remotes.some((r) => text.startsWith(r + '/'))) {
      // origin/HEAD only mirrors the remote default branch: skip the noise.
      if (!text.endsWith('/HEAD')) result.push({ kind: 'remote', name: text })
    } else result.push({ kind: 'local', name: text })
  }
  return result
}

/** A Chinese source text with values for its `{name}` placeholders, translated at display time. */
export type Phrase = { text: string; vars?: Vars }

/** Short, human relative time; falls back to a date after a week. */
export function relativeTime(iso: string, now = Date.now()): Phrase {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return { text: iso }
  const seconds = Math.round((now - time) / 1000)
  if (seconds < 0) return { text: iso.slice(0, 10) }
  if (seconds < 60) return { text: '刚刚' }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return { text: '{n} 分钟前', vars: { n: minutes } }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { text: '{n} 小时前', vars: { n: hours } }
  const days = Math.floor(hours / 24)
  if (days === 1) return { text: '昨天' }
  if (days < 7) return { text: '{n} 天前', vars: { n: days } }
  return { text: iso.slice(0, 10) }
}

let locale: string | undefined
/** Dates are written the way the interface's main language writes them, not the system's. */
export const setDateLocale = (lang: 'zh' | 'en') => void (locale = lang === 'en' ? 'en' : 'zh-CN')

const formats = new Map<string, Intl.DateTimeFormat>()
/** Making a formatter costs far more than using it, and lists write a date per row. */
export function dateText(date: Date, options: Intl.DateTimeFormatOptions): string {
  const key = locale + JSON.stringify(options)
  let format = formats.get(key)
  if (!format) formats.set(key, (format = new Intl.DateTimeFormat(locale, options)))
  return format.format(date)
}
/** Full local time, to the minute. */
export function fullTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : dateText(date, { dateStyle: 'medium', timeStyle: 'short' })
}

export function initials(name: string): string {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean)
  if (!words.length) return '?'
  // CJK names: last character reads best; latin names: first letters of up to two words.
  if (/[㐀-鿿]/.test(words[0])) return [...words.join('')].slice(-1)[0]
  return words
    .slice(0, 2)
    .map((w) => [...w][0].toUpperCase())
    .join('')
}

/** Stable hue (0-359) for a name, so the same author always gets the same color. */
export function avatarHue(name: string): number {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return hash % 360
}

export type FileKind = 'code' | 'data' | 'image' | 'doc' | 'style' | 'config' | 'archive' | 'file'
const kinds: Record<string, FileKind> = {}
for (const [kind, exts] of Object.entries({
  code: 'ts tsx js jsx mjs cjs py rb go rs java kt c h cc cpp hpp cs swift php lua sh ps1 bat vue svelte sql',
  data: 'json yaml yml toml xml csv lock',
  image: 'png jpg jpeg gif svg webp ico bmp avif',
  doc: 'md mdx txt rst pdf doc docx',
  style: 'css scss sass less html htm',
  config: 'gitignore gitattributes editorconfig env ini conf cfg npmrc',
  archive: 'zip gz tar 7z rar tgz',
}))
  for (const ext of exts.split(' ')) kinds[ext] = kind as FileKind

export function fileKind(path: string): FileKind {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name
  return kinds[ext] ?? 'file'
}

/** Splits a repo path into directory (with trailing slash) and file name. */
export function splitPath(path: string): [string, string] {
  const i = path.lastIndexOf('/')
  return [path.slice(0, i + 1), path.slice(i + 1)]
}

/** Day bucket for grouping history: 今天, 昨天, 近 7 天, then the calendar month. */
export function dayGroup(iso: string, now = Date.now()): Phrase {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { text: '更早' }
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const days = Math.floor((start.getTime() - new Date(date).setHours(0, 0, 0, 0)) / 86400000)
  if (days <= 0) return { text: '今天' }
  if (days === 1) return { text: '昨天' }
  if (days < 7) return { text: '近 7 天' }
  return { text: '{year} 年 {month} 月', vars: { year: date.getFullYear(), month: date.getMonth() + 1 } }
}

/**
 * Splits a name for CSS middle truncation: the head may shrink with an ellipsis while the
 * tail always shows, e.g. "feature/very-long-name" reads "feature/ve…long-name".
 */
export function splitMiddle(name: string): [string, string] {
  if ([...name].length <= 14) return [name, '']
  const last = name.slice(name.lastIndexOf('/') + 1)
  const tail = last.length >= 4 && last.length <= 12 && last !== name ? last : name.slice(-8)
  return [name.slice(0, name.length - tail.length), tail]
}

/** Match complete remote prefixes before shortening labels. Remotes can themselves contain '/'. */
export function groupRemoteBranches<T extends { name: string }>(remotes: string[], branches: T[]) {
  const names = [...remotes].sort((a, b) => b.length - a.length)
  const byRemote = new Map<string, T[]>()
  const unmatched: T[] = []
  for (const branch of branches) {
    const remote = names.find((name) => branch.name.startsWith(name + '/'))
    if (!remote) {
      unmatched.push(branch)
      continue
    }
    const group = byRemote.get(remote)
    if (group) group.push(branch)
    else byRemote.set(remote, [branch])
  }
  return { byRemote, unmatched }
}

/**
 * Groups branch names into folders by their first path segment when two or more share it
 * ("feat/a", "feat/b" → feat/). Single names stay at the top level, in their original order.
 */
export function branchFolders<T extends { name: string }>(items: T[]): { folder?: string; items: T[] }[] {
  const prefix = (name: string) => (name.includes('/') ? name.slice(0, name.indexOf('/')) : '')
  const counts = new Map<string, number>()
  for (const b of items) counts.set(prefix(b.name), (counts.get(prefix(b.name)) ?? 0) + 1)
  const groups: { folder?: string; items: T[] }[] = []
  const folders = new Map<string, { folder?: string; items: T[] }>()
  for (const b of items) {
    const p = prefix(b.name)
    if (!p || counts.get(p)! < 2) {
      groups.push({ items: [b] })
      continue
    }
    let group = folders.get(p)
    if (!group) {
      group = { folder: p, items: [] }
      folders.set(p, group)
      groups.push(group)
    }
    group.items.push(b)
  }
  return groups
}

/** Splits text around case-insensitive matches of a needle: odd indexes are matches. */
export function splitMatches(text: string, needle: string): string[] {
  if (!needle) return [text]
  const lower = text.toLowerCase()
  const n = needle.toLowerCase()
  const parts: string[] = []
  let from = 0
  for (let at = lower.indexOf(n); at >= 0 && n; at = lower.indexOf(n, from)) {
    parts.push(text.slice(from, at), text.slice(at, at + n.length))
    from = at + n.length
  }
  parts.push(text.slice(from))
  return parts
}

/** Tells a local branch from a remote one of the same name. */
export const branchKey = (b: { name: string; remote: boolean }) => (b.remote ? 'r' : 'l') + b.name
