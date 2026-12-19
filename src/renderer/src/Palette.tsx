import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Dialog } from './components'
import { useSharedIndicator } from './indicator'
import { SPRING_VARS } from './motion'
import { match } from './repoList'

export type Command = { label: string; hint?: string; icon?: ReactNode; keys?: string; run: () => void }

/** Ctrl+K: type to find an action, a branch or a repository, Enter to run it. */
export function Palette({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLSpanElement>(null)
  useSharedIndicator(list, mark, '[role=option][aria-selected=true]')
  const shown = useMemo(
    () =>
      commands
        .map((c, order) => ({ c, order, score: match(query, c.label, c.hint ?? '') }))
        .filter((x) => x.score >= 0)
        .sort((a, b) => a.score - b.score || a.order - b.order)
        .slice(0, 50)
        .map((x) => x.c),
    [commands, query],
  )
  const index = Math.min(at, Math.max(0, shown.length - 1))
  const run = (c: Command | undefined) => {
    if (!c) return
    close()
    // Let the dialog unmount first so the command's own prompt or dialog opens cleanly.
    setTimeout(c.run, 0)
  }
  const move = (to: number) => {
    const next = (to + shown.length) % shown.length
    setAt(next)
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <Dialog title="命令面板" close={close}>
      <div className="palette">
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={shown.length ? 'palette-' + index : undefined}
          aria-label="搜索命令、分支或仓库"
          placeholder="搜索命令、分支或仓库…"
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
        <div
          id="palette-list"
          role="listbox"
          ref={list}
          style={SPRING_VARS as CSSProperties}
        >
          {shown.map((c, i) => (
            <div
              key={c.label + (c.hint ?? '')}
              id={'palette-' + i}
              role="option"
              aria-selected={i === index}
              onPointerMove={() => i !== index && setAt(i)}
              onClick={() => run(c)}
            >
              {c.icon}
              <span>{c.label}</span>
              {c.hint && <small>{c.hint}</small>}
              {c.keys && <kbd>{c.keys}</kbd>}
            </div>
          ))}
          {!shown.length && <div className="hint">没有匹配的命令</div>}
          {/* Last child, so the option indexes used by move() still match the rendered rows. */}
          <span className="shared-indicator" ref={mark} aria-hidden="true" />
        </div>
      </div>
    </Dialog>
  )
}
