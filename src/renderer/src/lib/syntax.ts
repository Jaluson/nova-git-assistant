/**
 * Full syntax colouring, which arrives a moment after the text is on screen: callers draw with `highlight` (simple,
 * line by line, at once) and replace it with what this returns. The work is done in syntax.worker.ts.
 */
import { useEffect, useMemo, useState } from 'react'
import type { Token } from './highlight'

const extensions = {
  c: 'c h',
  cpp: 'cc cpp cxx hpp hh',
  csharp: 'cs',
  css: 'css',
  dart: 'dart',
  docker: 'dockerfile',
  dotenv: 'env',
  go: 'go',
  groovy: 'groovy gradle',
  html: 'html htm',
  ini: 'ini conf cfg editorconfig',
  java: 'java',
  javascript: 'js mjs cjs',
  json: 'json',
  json5: 'json5',
  jsonc: 'jsonc',
  jsx: 'jsx',
  kotlin: 'kt kts',
  less: 'less',
  make: 'makefile mk',
  markdown: 'md markdown',
  mdx: 'mdx',
  perl: 'pl pm',
  php: 'php',
  powershell: 'ps1 psm1 psd1',
  python: 'py pyi',
  r: 'r',
  ruby: 'rb',
  rust: 'rs',
  scala: 'scala',
  scss: 'scss',
  shellscript: 'sh bash zsh',
  sql: 'sql',
  svelte: 'svelte',
  swift: 'swift',
  toml: 'toml',
  tsx: 'tsx',
  typescript: 'ts mts cts',
  vue: 'vue',
  xml: 'xml svg xaml csproj props targets plist',
  yaml: 'yaml yml',
}
export type Grammar = keyof typeof extensions
export type SyntaxRequest = { id: number; codes: string[]; lang: Grammar }
/** One list of lines of tokens for each code asked about; nothing when it could not be coloured. */
export type SyntaxReply = { id: number; tokens?: Token[][][] }

const byExt = new Map(Object.entries(extensions).flatMap(([lang, all]) => all.split(' ').map((e) => [e, lang as Grammar])))

export function grammarOf(path: string): Grammar | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  return byExt.get(name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name)
}

/** Past this much text the simple colouring stays. */
const MOST = 600_000
/** Results kept, so that going back to a file shows its colours at once: so many at most, of so much text together. */
const KEPT = 60
const KEPT_TEXT = 2_000_000
const done = new Map<string, Token[][][]>()
let held = 0
/** Keys hold the text they were made from, so their length is what a result weighs. */
function keep(key: string, tokens: Token[][][]) {
  if (!done.has(key)) held += key.length
  done.set(key, tokens)
  while (done.size > KEPT || held > KEPT_TEXT) {
    const oldest = done.keys().next().value!
    done.delete(oldest)
    held -= oldest.length
  }
}
const waiting = new Map<number, (tokens?: Token[][][]) => void>()
let worker: Worker | null | undefined
let count = 0

function start(): Worker | null {
  if (typeof Worker === 'undefined') return null
  const made = new Worker(new URL('./syntax.worker.ts', import.meta.url), { type: 'module' })
  made.onmessage = ({ data }: MessageEvent<SyntaxReply>) => {
    waiting.get(data.id)?.(data.tokens)
    waiting.delete(data.id)
  }
  // A worker that does not run is not asked again.
  made.onerror = () => {
    worker = null
    for (const answer of waiting.values()) answer()
    waiting.clear()
  }
  return made
}

/**
 * The tokens of each of `codes`, read as a file of the kind `path` names; undefined until they are there, and for good
 * when the kind is not known or the text is too long.
 */
export function useSyntax(codes: readonly string[], path: string): Token[][][] | undefined {
  const lang = grammarOf(path)
  const key = useMemo(() => {
    const size = codes.reduce((n, c) => n + c.length, 0)
    return lang && size && size <= MOST ? lang + '\0' + codes.join('\u0001') : ''
  }, [codes, lang])
  const [got, setGot] = useState<{ key: string; tokens: Token[][][] }>()
  useEffect(() => {
    if (!key || done.has(key)) return
    worker ??= worker === null ? null : start()
    if (!worker) return
    const id = ++count
    waiting.set(id, (tokens) => {
      if (!tokens) return
      keep(key, tokens)
      setGot({ key, tokens })
    })
    worker.postMessage({ id, codes: [...codes], lang: lang! } satisfies SyntaxRequest)
    return () => void waiting.delete(id)
  }, [key])
  return key ? (done.get(key) ?? (got?.key === key ? got.tokens : undefined)) : undefined
}

/** The fuller tokens of a line where they spell out the same text, else the ones at hand. */
export function better(text: string, simple: Token[], full: Token[] | undefined): Token[] {
  if (!full) return simple
  // The grammar drops the carriage return of a CRLF file, which the line still holds.
  const tail = text.endsWith('\r') ? '\r' : ''
  if (full.map((t) => t.text).join('') + tail !== text) return simple
  return tail ? [...full, { text: tail }] : full
}
