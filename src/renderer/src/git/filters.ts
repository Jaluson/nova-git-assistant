// The history's search and filter state, kept free of React so it can be tested alone.
import { readStored } from '@/lib/persist'
import type { Label } from '@/ui/label'

export type SearchScope = 'message' | 'author' | 'code'
export const SCOPES: readonly SearchScope[] = ['message', 'author', 'code']
export type Filters = {
  query: string
  /** What `query` is matched against. */
  scope: SearchScope
  /** `query` is a regular expression. */
  regex: boolean
  caseSensitive: boolean
  author: string
  path: string
  days: number
  /** A range of days in place of `days`; '' leaves that end open. */
  since: string
  until: string
  current: boolean
  /** Repositories searched together, by id; none means the one on screen. */
  repos: string[]
}
export const blank: Filters = {
  query: '',
  scope: 'message',
  regex: false,
  caseSensitive: false,
  author: '',
  path: '',
  days: 0,
  since: '',
  until: '',
  current: false,
  repos: [],
}
/** Four digits are the fewest Git takes for a commit. */
export const looksLikeHash = (v: string) => /^[0-9a-f]{4,40}$/i.test(v.trim())

/** Saved filters of a repository, kept field by field only if the field has the right type (older storage lacks the new ones). */
export function savedFilters(id: string): Filters {
  const v = readStored<Partial<Record<keyof Filters, unknown>>>('history:' + id, {})
  const str = (x: unknown) => (typeof x === 'string' ? x : '')
  const day = (x: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(str(x)) ? str(x) : '')
  return {
    query: str(v.query),
    scope: SCOPES.includes(v.scope as SearchScope) ? (v.scope as SearchScope) : 'message',
    regex: v.regex === true,
    caseSensitive: v.caseSensitive === true,
    author: str(v.author),
    path: str(v.path),
    days: typeof v.days === 'number' && Number.isFinite(v.days) && v.days >= 0 ? v.days : 0,
    since: day(v.since),
    until: day(v.until),
    current: v.current === true,
    repos: Array.isArray(v.repos) ? v.repos.filter((r): r is string => typeof r === 'string') : [],
  }
}

export const periods = [
  { value: 0, label: '不限时间' },
  { value: 1, label: '24 小时内' },
  { value: 7, label: '7 天内' },
  { value: 30, label: '30 天内' },
  { value: 365, label: '一年内' },
]

/** One active filter: its name (for its clear button) and the text its chip shows. */
export type ActiveFilter = { name: string; chip: Label }
const label = (text: string, vars: Record<string, string | number>): Label => ({ text, vars })
const scopeNames: Record<SearchScope, string> = { message: '提交信息', author: '作者', code: '代码内容' }

/**
 * The chips for the filters in force. The search mode, regex and case chips only exist while there is a query:
 * without one they change nothing. `scope` is the branches the history is limited to (kept outside the filters).
 */
export function buildActive(filters: Filters, scope?: string[]): ActiveFilter[] {
  const period = periods.find((p) => p.value === filters.days && p.value)
  const searching = !!filters.query.trim()
  return [
    ...(searching && filters.scope !== 'message' ? [{ name: '模式', chip: label('搜索：{value}', { value: scopeNames[filters.scope] }) }] : []),
    ...(searching && filters.regex ? [{ name: '正则', chip: '正则表达式' }] : []),
    ...(searching && filters.caseSensitive ? [{ name: '大小写', chip: '区分大小写' }] : []),
    ...(filters.author ? [{ name: '作者', chip: label('作者：{value}', { value: filters.author }) }] : []),
    ...(filters.path ? [{ name: '路径', chip: label('路径：{value}', { value: filters.path }) }] : []),
    ...(period ? [{ name: '时间', chip: label('时间：{value}', { value: period.label }) }] : []),
    ...(filters.since || filters.until
      ? [{ name: '时间', chip: label('时间：{value}', { value: `${filters.since} – ${filters.until}` }) }]
      : []),
    ...(filters.repos.length ? [{ name: '仓库', chip: label('仓库：所选 {count} 个', { count: filters.repos.length }) }] : []),
    ...(filters.current ? [{ name: '范围', chip: label('范围：{value}', { value: '仅当前分支' }) }] : []),
    ...(scope?.length ? [{ name: '分支', chip: label('分支：所选 {count} 个', { count: scope.length }) }] : []),
  ]
}

/** What clearing the chip `name` changes in the filters (the branch chip is cleared through `setScope`). */
export function clearOne(name: string): Partial<Filters> {
  switch (name) {
    case '模式':
      return { scope: 'message' }
    case '正则':
      return { regex: false }
    case '大小写':
      return { caseSensitive: false }
    case '作者':
      return { author: '' }
    case '路径':
      return { path: '' }
    case '时间':
      return { days: 0, since: '', until: '' }
    case '仓库':
      return { repos: [] }
    default:
      return { current: false }
  }
}

/** Why a regular expression is obviously unusable, or '' when it looks fine. Git's own parser has the last word. */
export function regexProblem(source: string): '' | '括号不成对' | '正则表达式不完整' {
  let depth = 0
  let klass = false
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '\\') {
      if (i === source.length - 1) return '正则表达式不完整'
      i++
    } else if (klass) {
      if (c === ']') klass = false
    } else if (c === '[') {
      klass = true
      // A ']' right after '[' or '[^' is a literal member of the class.
      if (source[i + 1] === '^') i++
      if (source[i + 1] === ']') i++
    } else if (c === '(') depth++
    else if (c === ')' && --depth < 0) return '括号不成对'
  }
  return klass || depth ? '括号不成对' : ''
}
