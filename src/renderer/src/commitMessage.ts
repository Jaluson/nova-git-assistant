export type Trailer = { key: string; value: string; name?: string; email?: string }
export type Block = { kind: 'p'; text: string } | { kind: 'list'; ordered: boolean; items: string[] }

const trailerLine = /^([A-Za-z][\w-]*):\s+(\S.*)$/
const bullet = /^\s{0,3}(?:([-*+])|(\d{1,3})[.)])\s+(.*)$/

/**
 * Splits a commit body into light Markdown blocks (paragraphs and lists) and git trailers
 * such as `Co-Authored-By: Name <mail>`. Trailers are only taken from the last paragraph,
 * and only when every line of it is a trailer, like `git interpret-trailers` does.
 */
export function parseMessage(body: string): { blocks: Block[]; trailers: Trailer[] } {
  const paragraphs = body
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^\n+|\s+$/g, ''))
    .filter(Boolean)
  let trailers: Trailer[] = []
  const last = paragraphs.at(-1)?.split('\n')
  if (last && last.every((l) => trailerLine.test(l))) {
    paragraphs.pop()
    trailers = last.map((l) => {
      const [, key, value] = trailerLine.exec(l)!
      const person = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(value)
      return person ? { key, value, name: person[1] || person[2], email: person[2] } : { key, value }
    })
  }
  const blocks: Block[] = []
  for (const paragraph of paragraphs) {
    let text: string[] = []
    const flush = () => {
      if (text.length) blocks.push({ kind: 'p', text: text.join('\n') })
      text = []
    }
    for (const line of paragraph.split('\n')) {
      const item = bullet.exec(line)
      const list = blocks.at(-1)
      if (item) {
        flush()
        const ordered = !item[1]
        if (list?.kind === 'list' && list.ordered === ordered && !text.length) list.items.push(item[3])
        else blocks.push({ kind: 'list', ordered, items: [item[3]] })
      } else if (!text.length && list?.kind === 'list' && /^\s+\S/.test(line)) {
        // An indented line continues the previous item.
        list.items[list.items.length - 1] += ' ' + line.trim()
      } else text.push(line)
    }
    flush()
    // Lists from separate paragraphs stay separate blocks.
    blocks.push({ kind: 'p', text: '' })
  }
  return { blocks: blocks.filter((b) => b.kind === 'list' || b.text), trailers }
}

/** Splits text on `code` spans: odd indexes are code. */
export const inlineCode = (text: string): string[] => text.split(/`([^`\n]+)`/)

/** Co-author style trailers that name a person. */
export const isPersonTrailer = (t: Trailer) =>
  !!t.email && /^(co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by|helped-by)$/i.test(t.key)
