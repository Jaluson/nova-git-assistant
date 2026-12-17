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

/** Short, human relative time in Chinese; falls back to a date after a week. */
export function relativeTime(iso: string, now = Date.now()): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return iso
  const seconds = Math.round((now - time) / 1000)
  if (seconds < 0) return iso.slice(0, 10)
  if (seconds < 60) return '刚刚'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days === 1) return '昨天'
  if (days < 7) return `${days} 天前`
  return iso.slice(0, 10)
}

/** Full local time for tooltips. */
export function fullTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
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
