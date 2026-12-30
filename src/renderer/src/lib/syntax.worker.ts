/**
 * Colours code with the grammars VS Code uses (Shiki), off the thread that draws. The page's security policy allows no
 * WebAssembly, so the grammars run on the JavaScript regular expression engine. A language is loaded the first time a
 * file of it is shown. The theme holds no colours to look at: each one stands for a token class of the app, whose real
 * colour comes from the style sheet and so follows light, dark and the accent.
 */
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import type { Token, TokenClass } from './highlight'
import type { Grammar, SyntaxReply, SyntaxRequest } from './syntax'

const grammars: Record<Grammar, () => Promise<unknown>> = {
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  csharp: () => import('@shikijs/langs/csharp'),
  css: () => import('@shikijs/langs/css'),
  dart: () => import('@shikijs/langs/dart'),
  docker: () => import('@shikijs/langs/docker'),
  dotenv: () => import('@shikijs/langs/dotenv'),
  go: () => import('@shikijs/langs/go'),
  groovy: () => import('@shikijs/langs/groovy'),
  html: () => import('@shikijs/langs/html'),
  ini: () => import('@shikijs/langs/ini'),
  java: () => import('@shikijs/langs/java'),
  javascript: () => import('@shikijs/langs/javascript'),
  json: () => import('@shikijs/langs/json'),
  json5: () => import('@shikijs/langs/json5'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  jsx: () => import('@shikijs/langs/jsx'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  less: () => import('@shikijs/langs/less'),
  make: () => import('@shikijs/langs/make'),
  markdown: () => import('@shikijs/langs/markdown'),
  mdx: () => import('@shikijs/langs/mdx'),
  perl: () => import('@shikijs/langs/perl'),
  php: () => import('@shikijs/langs/php'),
  powershell: () => import('@shikijs/langs/powershell'),
  python: () => import('@shikijs/langs/python'),
  r: () => import('@shikijs/langs/r'),
  ruby: () => import('@shikijs/langs/ruby'),
  rust: () => import('@shikijs/langs/rust'),
  scala: () => import('@shikijs/langs/scala'),
  scss: () => import('@shikijs/langs/scss'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  sql: () => import('@shikijs/langs/sql'),
  svelte: () => import('@shikijs/langs/svelte'),
  swift: () => import('@shikijs/langs/swift'),
  toml: () => import('@shikijs/langs/toml'),
  tsx: () => import('@shikijs/langs/tsx'),
  typescript: () => import('@shikijs/langs/typescript'),
  vue: () => import('@shikijs/langs/vue'),
  xml: () => import('@shikijs/langs/xml'),
  yaml: () => import('@shikijs/langs/yaml'),
}

/** Scopes of each class. A longer scope beats a shorter one, so the exceptions need no order. */
const scopes: [TokenClass | undefined, string[]][] = [
  ['com', ['comment', 'punctuation.definition.comment']],
  ['str', ['string', 'constant.other.symbol', 'markup.inline.raw']],
  ['num', ['constant.numeric', 'keyword.other.unit']],
  ['lit', ['constant.language']],
  [
    'kw',
    [
      'keyword',
      'storage',
      'variable.language',
      'keyword.operator.new',
      'keyword.operator.expression',
      'keyword.operator.logical.python',
      'markup.heading',
      'entity.name.section',
    ],
  ],
  ['fn', ['entity.name.function', 'support.function']],
  [
    'type',
    ['entity.name.type', 'entity.name.class', 'entity.other.inherited-class', 'support.type', 'support.class', 'storage.type.java', 'storage.type.cs'],
  ],
  ['tag', ['entity.name.tag']],
  ['attr', ['entity.other.attribute-name']],
  ['prop', ['support.type.property-name', 'meta.object-literal.key', 'variable.other.property', 'markup.quote']],
  // Plain: operators, and the code inside the placeholders of a template string.
  [undefined, ['keyword.operator', 'meta.template.expression', 'meta.embedded']],
]
/** The stand-in colour of each rule; plain text has the first one. */
const stand = (i: number) => '#' + (i + 1).toString(16).padStart(6, '0')
const classOf = new Map(scopes.map(([cls], i) => [stand(i), cls]))
const theme = {
  name: 'nova',
  type: 'light' as const,
  colors: { 'editor.foreground': '#000000', 'editor.background': '#ffffff' },
  tokenColors: scopes.map(([, scope], i) => ({ scope, settings: { foreground: stand(i) } })),
}

const highlighter = createHighlighterCore({ themes: [theme], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) })
const loading = new Map<Grammar, Promise<void>>()

self.onmessage = async ({ data: { id, codes, lang } }: MessageEvent<SyntaxRequest>) => {
  let tokens: Token[][][] | undefined
  try {
    const shiki = await highlighter
    let load = loading.get(lang)
    if (!load) loading.set(lang, (load = grammars[lang]().then((grammar) => shiki.loadLanguage(grammar as never))))
    await load
    tokens = codes.map((code) =>
      shiki.codeToTokensBase(code, { lang, theme: 'nova', tokenizeMaxLineLength: 2000, tokenizeTimeLimit: 300 }).map((line) => {
        const out: Token[] = []
        for (const { content, color } of line) {
          const cls = classOf.get(color?.toLowerCase() ?? '')
          const last = out.at(-1)
          if (last && last.cls === cls) last.text += content
          else out.push(cls ? { text: content, cls } : { text: content })
        }
        return out
      }),
    )
  } catch {
    // A grammar the engine cannot run leaves the simple colouring in place.
  }
  self.postMessage({ id, tokens } satisfies SyntaxReply)
}
