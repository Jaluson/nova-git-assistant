/**
 * The text field of a conflict: CodeMirror with line numbers, search and undo, the colouring of the rest of the app,
 * and, against the current version, the lines and words that differ. It only ever hands out plain line feeds; the
 * caller converts back.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { unifiedMergeView } from '@codemirror/merge'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Annotation, EditorState, type Range, StateEffect, StateField, type Text } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view'
import type { Token } from '@/lib/highlight'
import { useTx } from '@/lib/i18n'
import { useSyntax } from '@/lib/syntax'

const plain = (text: string) => text.replace(/\r\n|\r/g, '\n')
/** A change that comes from outside, which is not to be handed back. */
const outside = Annotation.define<boolean>()

const paint = StateEffect.define<Token[][]>()
function marks(doc: Text, tokens: Token[][]) {
  const out: Range<Decoration>[] = []
  for (let n = 1; n <= Math.min(doc.lines, tokens.length); n++) {
    let at = doc.line(n).from
    const end = doc.line(n).to
    for (const { text, cls } of tokens[n - 1]) {
      const to = at + text.length
      if (to > end) break
      if (cls && text) out.push(Decoration.mark({ class: 'tk-' + cls }).range(at, to))
      at = to
    }
  }
  return Decoration.set(out)
}
// Between two answers the colours move with the text as it is typed.
const colours = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(paint)) return marks(tr.state.doc, e.value)
    return set.map(tr.changes)
  },
  provide: (field) => EditorView.decorations.from(field),
})

const tint = (name: string, part: number) => `color-mix(in srgb, var(${name}) ${part}%, transparent)`
const look = EditorView.theme({
  '&': { background: 'var(--well)', color: 'var(--fg)', fontSize: 'var(--fs-code)' },
  // The pane around it shows the focus: a frame round the text would cut across the two halves.
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: 'var(--diff-lh)' },
  '.cm-content': { minHeight: '72px', padding: '4px 0', caretColor: 'var(--fg)', tabSize: '4' },
  '.cm-gutters': { background: 'transparent', color: 'var(--faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '5ch', padding: '0 1ch 0 0' },
  '.cm-activeLineGutter': { background: 'transparent', color: 'var(--fg)' },
  '.cm-selectionMatch': { background: tint('--accent', 14) },
  '.cm-searchMatch': { background: tint('--st-mod', 22) },
  '.cm-searchMatch-selected': { background: tint('--st-mod', 45) },
  // Changes are told by the ground of the line and of the words, never by a bar at the side.
  '.cm-changedLine, .cm-inlineChangedLine': { background: 'var(--add-bg)' },
  '&.cm-merge-b .cm-changedText': { background: tint('--st-add', 24) },
  '.cm-deletedChunk': { background: tint('--st-del', 10), paddingLeft: '6px' },
  '&.cm-merge-b .cm-deletedText': { background: tint('--st-del', 24) },
  '.cm-deletedChunk del': { textDecoration: 'none' },
  '.cm-panels': { background: 'var(--raised)', color: 'var(--fg)', fontFamily: 'var(--sans)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
  '.cm-panel.cm-search': { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px', padding: '6px 32px 6px 8px' },
  '.cm-panel.cm-search br': { flexBasis: '100%', height: '0' },
  '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: 'var(--fs-xs)' },
  '.cm-panel.cm-search [name=close]': { top: '6px', right: '8px', color: 'var(--muted)' },
  '.cm-textfield': {
    margin: '0',
    padding: '2px 8px',
    fontSize: 'var(--fs-sm)',
    background: 'var(--well)',
    border: '1px solid var(--line)',
    borderRadius: 'var(--radius-sm)',
  },
  '.cm-button': {
    margin: '0',
    padding: '2px 8px',
    fontSize: 'var(--fs-sm)',
    background: 'transparent',
    border: '1px solid var(--line)',
    borderRadius: 'var(--radius-sm)',
  },
  '.cm-button:active': { background: 'var(--hover)' },
})

export function CodeEditor({
  value,
  label,
  path,
  original,
  lead,
  change,
}: {
  value: string
  label: string
  /** Names the kind of file, for the colouring. */
  path: string
  /** What the changed lines and words are marked against. */
  original?: string
  /** The lines of the file above this text, so that it is coloured as part of that file. */
  lead?: string[]
  change: (text: string) => void
}) {
  const t = useTx()
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const changed = useRef(change)
  changed.current = change
  const text = plain(value)

  useLayoutEffect(() => {
    const made = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          search({ top: true }),
          highlightSelectionMatches(),
          keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
          colours,
          original === undefined ? [] : unifiedMergeView({ original: plain(original), gutter: false, mergeControls: false }),
          look,
          EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false' }),
          EditorState.phrases.of({
            Find: t('查找'),
            Replace: t('替换为'),
            next: t('下一个'),
            previous: t('上一个'),
            all: t('全部选中'),
            'match case': t('区分大小写'),
            regexp: t('正则表达式'),
            'by word': t('全词匹配'),
            replace: t('替换'),
            'replace all': t('全部替换'),
            close: t('关闭'),
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((tr) => tr.annotation(outside))) changed.current(u.state.doc.toString())
          }),
        ],
      }),
    })
    view.current = made
    made.focus()
    return () => made.destroy()
  }, [])

  useEffect(() => {
    const v = view.current!
    if (v.state.doc.toString() !== text)
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, annotations: outside.of(true) })
  }, [text])

  const above = useMemo(() => (lead?.length ? lead.join('\n') + '\n' : ''), [lead?.join('\n')])
  // Colouring reads all of it: typing waits for a pause rather than asking once for every key.
  const source = above + text
  const [settled, settle] = useState(source)
  useEffect(() => {
    const timer = setTimeout(() => settle(source), 150)
    return () => clearTimeout(timer)
  }, [source])
  const full = useSyntax(useMemo(() => [settled], [settled]), path)
  useEffect(() => {
    if (full) view.current!.dispatch({ effects: paint.of(full[0].slice(lead?.length ?? 0)) })
  }, [full])

  return <div className="cf-editor" ref={host} />
}
