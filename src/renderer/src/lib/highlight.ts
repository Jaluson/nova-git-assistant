/**
 * Small line-by-line syntax highlighter for diffs. It knows comments, strings, numbers,
 * keywords, literals, types, calls and markup tags for the common languages; anything it
 * does not recognise stays plain text. Block comments and Python triple quotes carry over
 * between lines through `state`.
 */
export type TokenClass = 'kw' | 'lit' | 'str' | 'num' | 'com' | 'fn' | 'type' | 'tag' | 'attr' | 'prop'
export type Token = { text: string; cls?: TokenClass }
export type Lang = 'c' | 'hash' | 'css' | 'json' | 'markup' | 'sql' | 'md' | 'plain'
/** Open multi-line construct at the end of a line. */
export type State = '' | 'block' | 'triple' | 'markup-comment'

const families: Record<Exclude<Lang, 'plain'>, string> = {
  c: 'ts tsx js jsx mjs cjs mts cts java kt kts c h cc cpp hpp cs swift go rs php dart scala groovy vue svelte',
  hash: 'py rb sh bash zsh ps1 psm1 yaml yml toml ini conf cfg r pl gitignore gitattributes editorconfig env dockerfile makefile',
  css: 'css scss sass less',
  json: 'json jsonc json5 lock',
  markup: 'html htm xml svg xaml csproj props targets plist',
  sql: 'sql',
  md: 'md mdx markdown',
}
const byExt: Record<string, Lang> = {}
for (const [lang, exts] of Object.entries(families)) for (const e of exts.split(' ')) byExt[e] = lang as Lang

export function langOf(path: string): Lang {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name
  return byExt[ext] ?? 'plain'
}

const words = (s: string) => new Set(s.split(' '))
const keywords = {
  c: words(
    'abstract as async await break case catch class const continue debugger declare default defer delete do else enum export extends final finally fn for from func function get go if impl implements import in instanceof interface internal let loop match mod module mut namespace new of override package private protected pub public readonly return satisfies set static struct super switch template this throw trait try type typeof typename union unsafe use using var virtual void where while with yield chan map select range',
  ),
  hash: words(
    'and as assert async await break case class continue def del do done elif else end esac except export fi finally for from function global if import in is lambda local module nonlocal not or pass raise require rescue return then try unless until when while with yield param begin',
  ),
  sql: words(
    'select from where insert into values update set delete create table index view drop alter add join left right inner outer on group by order having limit offset as and or not null is in like distinct union all primary key foreign references default case when then else end begin commit rollback',
  ),
}
const literals = words('true false null undefined nil None True False NaN Infinity yes no on off')

/** Highlights one line. Returns the tokens and the state for the next line. */
export function highlight(line: string, lang: Lang, state: State = ''): { tokens: Token[]; state: State } {
  const tokens: Token[] = []
  const push = (text: string, cls?: TokenClass) => {
    if (!text) return
    const last = tokens.at(-1)
    if (last && last.cls === cls) last.text += text
    else tokens.push(cls ? { text, cls } : { text })
  }
  if (lang === 'plain' || line.length > 2000) return { tokens: [{ text: line }], state: '' }
  let i = 0
  // Finish a construct left open by the previous line.
  const close = (end: string, cls: TokenClass): boolean => {
    const at = line.indexOf(end, i)
    if (at < 0) {
      push(line.slice(i), cls)
      i = line.length
      return false
    }
    push(line.slice(i, at + end.length), cls)
    i = at + end.length
    return true
  }
  if (state === 'block' && !close('*/', 'com')) return { tokens, state }
  if (state === 'triple' && !close('"""', 'str')) return { tokens, state }
  if (state === 'markup-comment' && !close('-->', 'com')) return { tokens, state }
  if (lang === 'md') {
    const m = /^(#{1,6}\s.*|>.*|\s*(?:[-*+]|\d+\.)\s)/.exec(line)
    if (m) push(m[0], m[0].startsWith('#') ? 'kw' : 'prop')
    i = m?.[0].length ?? 0
    for (const part of line.slice(i).split(/(`[^`]+`)/)) push(part, part.startsWith('`') ? 'str' : undefined)
    return { tokens, state: '' }
  }
  const kw = lang === 'c' || lang === 'css' ? keywords.c : lang === 'sql' ? keywords.sql : keywords.hash
  while (i < line.length) {
    const rest = line.slice(i)
    let m: RegExpExecArray | null
    if (lang === 'markup') {
      if (rest.startsWith('<!--')) {
        if (!close('-->', 'com')) return { tokens, state: 'markup-comment' }
      } else if ((m = /^(<\/?)([\w:.-]+)/.exec(rest))) {
        push(m[1])
        push(m[2], 'tag')
        i += m[0].length
      } else if ((m = /^([\w:.-]+)(=)/.exec(rest))) {
        push(m[1], 'attr')
        push(m[2])
        i += m[0].length
      } else if ((m = /^("[^"]*"?|'[^']*'?)/.exec(rest))) {
        push(m[0], 'str')
        i += m[0].length
      } else {
        m = /^[^<"'\w]+|^\w+/.exec(rest)!
        push(m[0])
        i += m[0].length
      }
      continue
    }
    const lineComment = { hash: '#', sql: '--', c: '//', json: '//' }[lang as string] ?? ''
    if (lineComment && rest.startsWith(lineComment)) {
      push(rest, 'com')
      break
    }
    if ((lang === 'c' || lang === 'css' || lang === 'json') && rest.startsWith('/*')) {
      i += 2
      push('/*', 'com')
      if (!close('*/', 'com')) return { tokens, state: 'block' }
      continue
    }
    if (lang === 'hash' && rest.startsWith('"""')) {
      push('"""', 'str')
      i += 3
      if (!close('"""', 'str')) return { tokens, state: 'triple' }
      continue
    }
    if ((m = /^(["'`])(?:\\.|(?!\1).)*\1?/.exec(rest))) {
      // JSON keys read better as properties than as strings.
      const key = lang === 'json' && /^\s*:/.test(rest.slice(m[0].length))
      push(m[0], key ? 'prop' : 'str')
      i += m[0].length
      continue
    }
    if ((m = /^(?:0x[\da-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)[a-z]*\b/i.exec(rest))) {
      push(m[0], 'num')
      i += m[0].length
      continue
    }
    if (lang === 'css' && (m = /^([\w-]+)(\s*:)/.exec(rest)) && !/[{]/.test(rest.slice(m[0].length).split(';')[0])) {
      push(m[1], 'prop')
      push(m[2])
      i += m[0].length
      continue
    }
    if ((m = /^[A-Za-z_$@][\w$]*/.exec(rest))) {
      const word = m[0]
      const next = rest.slice(word.length)
      const lower = lang === 'sql' ? word.toLowerCase() : word
      const cls: TokenClass | undefined = literals.has(word)
        ? 'lit'
        : kw.has(lower) && lang !== 'json' && lang !== 'css'
          ? 'kw'
          : /^\s*\(/.test(next)
            ? 'fn'
            : /^[A-Z][a-z]\w*$/.test(word) && lang !== 'sql'
              ? 'type'
              : undefined
      push(word, cls)
      i += word.length
      continue
    }
    m = /^\s+|^[^\w\s"'`/#$@-]+|^./.exec(rest)!
    push(m[0])
    i += m[0].length
  }
  return { tokens, state: '' }
}
