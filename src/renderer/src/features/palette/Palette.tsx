import { Fragment, type ReactNode, useMemo, useRef, useState } from 'react'
import { IconSearch } from '@/icons'
import type { Vars } from '@shared/i18n'
import { T, useTx, useTxPrimary } from '@/lib/i18n'
import { useFlip } from '@/motion/flip'
import { useSharedIndicator } from '@/motion/indicator'
import { Dialog } from '@/ui/Dialog'
import { ClearButton } from '@/ui/EmptyState'
import { match } from '@/git/repoList'
import { readStored, writeStored } from '@/lib/persist'

/** `label` and `hint` are Chinese source texts; `labelVars` fills the placeholders of `label`. */
export type Command = {
  label: string
  labelVars?: Vars
  hint?: string
  icon?: ReactNode
  keys?: string
  /** Where it is listed before anything is typed: about the open commit, a repository or ref to go to, else a command. */
  group?: 'object' | 'place'
  run: () => void
}

const RECENT = 'palette-recent'
/** Hints that only name what an entry is. */
const KINDS = new Set(['分支', '标签'])
const keyOf = (c: Command) => c.label + JSON.stringify(c.labelVars ?? '')
/** Places are found by typing; before that only so many are listed. */
const PLACES = 8

/** Ctrl+K: type to find an action, a branch or a repository, Enter to run it. */
export function Palette({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLSpanElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const t = useTx()
  const tp = useTxPrimary()
  useSharedIndicator(list, mark, '[role=option][aria-selected=true]')
  useFlip(list, { exits: false })
  const typed = !!query.trim()
  const [used] = useState(() => readStored<string[]>(RECENT, []))
  /** Before anything is typed: what the open view is about, what was used last, where to go, then every command. */
  const sections = useMemo(() => {
    const last = used.map((key) => commands.find((c) => c.group !== 'object' && keyOf(c) === key)).filter((c) => !!c)
    const rest = commands.filter((c) => !last.includes(c))
    return [
      { title: '当前提交', list: rest.filter((c) => c.group === 'object') },
      { title: '最近使用', list: last },
      { title: '仓库与分支', list: rest.filter((c) => c.group === 'place').slice(0, PLACES) },
      { title: '全部命令', list: rest.filter((c) => !c.group) },
    ].filter((s) => s.list.length)
  }, [commands, used])
  const found = useMemo(
    () =>
      commands
        // Both languages are searchable: the Chinese source and the text shown now.
        .map((c, order) => ({
          c,
          order,
          score: match(
            query,
            `${c.label} ${t(c.label, c.labelVars)}`,
            `${c.hint ?? ''} ${c.hint ? t(c.hint) : ''}`,
          ),
        }))
        .filter((x) => x.score >= 0)
        .sort((a, b) => a.score - b.score || a.order - b.order)
        .slice(0, 50)
        .map((x) => x.c),
    [commands, query, t],
  )
  const shown = typed ? found : sections.flatMap((s) => s.list)
  /** The heading above an option, by the option's place. */
  const heads = new Map<number, string>()
  if (!typed) sections.reduce((from, s) => (heads.set(from, s.title), from + s.list.length), 0)
  const index = Math.min(at, Math.max(0, shown.length - 1))
  const run = (c: Command | undefined) => {
    if (!c) return
    writeStored(RECENT, [keyOf(c), ...used.filter((k) => k !== keyOf(c))].slice(0, 5))
    close()
    // Let the dialog unmount first so the command's own prompt or dialog opens cleanly.
    setTimeout(c.run, 0)
  }
  const move = (to: number) => {
    const next = (to + shown.length) % shown.length
    setAt(next)
    const row = list.current?.querySelector('#palette-' + next)
    // The first of a section brings its heading along.
    ;(heads.has(next) ? row?.previousElementSibling : undefined)?.scrollIntoView({ block: 'nearest' })
    row?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <Dialog title="命令面板" close={close} bare backdropClose>
      <div className="palette">
        <div className="pal-field">
          <IconSearch aria-hidden="true" />
          <input
            ref={field}
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={shown.length ? 'palette-' + index : undefined}
            aria-label={t('搜索命令、分支、标签或仓库')}
            placeholder={tp('搜索命令、分支、标签或仓库…')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setAt(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (shown.length) move(index + (e.key === 'ArrowDown' ? 1 : -1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                run(shown[index])
              }
            }}
          />
        </div>
        <div
          id="palette-list"
          role="listbox"
          ref={list}
        >
          {shown.map((c, i) => (
            <Fragment key={keyOf(c) + (c.hint ?? '')}>
            {heads.has(i) && (
              <div className="pal-head" role="presentation">
                <T>{heads.get(i)!}</T>
              </div>
            )}
            <div
              id={'palette-' + i}
              role="option"
              aria-selected={i === index}
              onPointerMove={() => i !== index && setAt(i)}
              onClick={() => run(c)}
            >
              {c.icon}
              <div className="pal-text">
                <span>
                  <T vars={c.labelVars}>{c.label}</T>
                </span>
                {/* The kind alone is said by the icon; it still finds the entry. */}
                {c.hint && !(c.icon && KINDS.has(c.hint)) && (
                  <small>
                    <T>{c.hint}</T>
                  </small>
                )}
              </div>
              {c.keys && <kbd>{c.keys}</kbd>}
            </div>
            </Fragment>
          ))}
          {!shown.length && (
            <div className="hint">
              <T>没有匹配的命令</T>
              {typed && <ClearButton field={field} clear={() => setQuery('')} />}
            </div>
          )}
          <span className="shared-indicator" ref={mark} aria-hidden="true" />
        </div>
        <footer className="pal-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            <T>选择</T>
          </span>
          <span>
            <kbd>Enter</kbd>
            <T>执行</T>
          </span>
          <span>
            <kbd>Esc</kbd>
            <T>关闭</T>
          </span>
        </footer>
      </div>
    </Dialog>
  )
}
