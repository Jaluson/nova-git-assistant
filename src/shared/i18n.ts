import { en } from './i18n-en'
export { defaultLangPrefs } from './defaults'

/**
 * Interface languages. Chinese is the source language: every visible string is written in Chinese in the code, and
 * `i18n-en.ts` maps each Chinese text to its English. A text without an entry shows its Chinese as it is.
 */
export type Lang = 'zh' | 'en'
/** The primary language is shown as is; the secondary one, muted beside it, or `off`. */
export type LangPrefs = { primaryLang: Lang; secondaryLang: Lang | 'off' }
/** Values for `{name}` placeholders. A string value that is itself a known text (an operation's name) is translated too. */
export type Vars = Record<string, string | number>

/**
 * A dictionary key with placeholders, as a pattern for texts built at run time (a Git message naming a branch).
 * Only keys with enough fixed text qualify, so a short key like `{op}中` cannot match an unrelated sentence.
 */
type Pattern = { key: string; names: string[]; re: RegExp }
let patterns: Pattern[] | undefined
const MIN_FIXED_TEXT = 5
function patternsOf(): Pattern[] {
  if (patterns) return patterns
  patterns = []
  for (const key of Object.keys(en)) {
    const parts = key.split(/\{(\w+)\}/)
    const fixed = parts.filter((_, i) => i % 2 === 0).join('')
    // Short fixed text still qualifies with three Chinese characters or fullwidth punctuation (找不到 {name}).
    const cjk = (fixed.match(/[\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]/g) ?? []).length
    if (fixed.length < MIN_FIXED_TEXT && cjk < 3) continue
    const names: string[] = []
    const source = parts
      .map((part, i) => {
        if (i % 2 === 1) {
          names.push(part!)
          return '(.+?)'
        }
        return part!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      })
      .join('')
    patterns.push({ key, names, re: new RegExp(`^${source}$`) })
  }
  // The longer keys first, so the most specific pattern wins.
  patterns.sort((a, b) => b.key.length - a.key.length)
  return patterns
}

const LINE_CACHE_LIMIT = 5000
const lineCache = new Map<string, string>()
/** The English of one line: an exact entry, else a pattern match with its values translated, else the line itself. */
function englishOf(line: string): string {
  if (Object.hasOwn(en, line)) return en[line]!
  const cached = lineCache.get(line)
  if (cached !== undefined) return cached
  let out: string | undefined
  for (const p of patternsOf()) {
    const m = p.re.exec(line)
    if (!m) continue
    out = en[p.key]!.replace(/\{(\w+)\}/g, (whole, name: string) => {
      const i = p.names.indexOf(name)
      return i < 0 ? whole : englishOf(m[i + 1]!)
    })
    break
  }
  // A list joined with 、 (branch names, a set of skipped items) translates item by item, joined with commas.
  if (out === undefined && line.includes('、')) {
    const items = line.split('、')
    const translated = items.map(englishOf)
    // Only when some item is known: an untranslated line (a commit subject) must not come back with its 、 swapped for commas.
    if (translated.some((item, i) => item !== items[i])) out = translated.join(', ')
  }
  out ??= line
  if (lineCache.size >= LINE_CACHE_LIMIT) lineCache.clear()
  lineCache.set(line, out)
  return out
}

/** Looks a text up in one language. Each line translates on its own, so a multi-line text (a rule's explanation plus Git's output) keeps its shape. */
function translate(text: string, lang: Lang): string {
  if (lang === 'zh') return text
  return text.split('\n').map(englishOf).join('\n')
}

/** English nouns that follow a count, each with its singular. The word between is for "1 uncommitted changes". */
const singulars: Record<string, string> = {
  commits: 'commit',
  files: 'file',
  authors: 'author',
  branches: 'branch',
  changes: 'change',
  lines: 'line',
  conflicts: 'conflict',
  tags: 'tag',
  stashes: 'stash',
  repositories: 'repository',
  days: 'day',
}
// A placeholder and its noun; not the end of a range ("0–1 commits").
const counted = new RegExp(`(?<![–-])\\{(\\w+)\\} ((?:uncommitted |other |more |changed |local )?)(${Object.keys(singulars).join('|')})\\b`, 'g')
/** Chooses the singular in the template, before it is filled, so that what is filled in is never rewritten. */
const singular = (template: string, vars: Vars) =>
  template.replace(counted, (whole, name: string, word: string, noun: string) =>
    String(vars[name]) === '1' ? `{${name}} ${word}${singulars[noun]}` : whole,
  )

/** Fills `{name}` placeholders. They are filled after the lookup, so the dictionary keys keep them. */
function fill(text: string, lang: Lang, vars?: Vars): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in vars)) return whole
    const value = vars[name]!
    return typeof value === 'string' ? translate(value, lang) : String(value)
  })
}

/** The text in the primary language, and the secondary one (empty when off or identical to the primary). */
export function localize(template: string, prefs: LangPrefs, vars?: Vars): { primary: string; secondary: string } {
  const say = (lang: Lang) => {
    const found = translate(template, lang)
    return fill(lang === 'en' && vars ? singular(found, vars) : found, lang, vars)
  }
  const primary = say(prefs.primaryLang)
  const secondary = prefs.secondaryLang === 'off' ? '' : say(prefs.secondaryLang)
  return { primary, secondary: secondary === primary ? '' : secondary }
}

/** One line for plain-text places (window titles, dialogs, tooltips): "primary · secondary". */
export function tx(template: string, prefs: LangPrefs, vars?: Vars): string {
  const { primary, secondary } = localize(template, prefs, vars)
  return secondary ? `${primary} · ${secondary}` : primary
}
