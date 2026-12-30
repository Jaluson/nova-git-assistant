// An answer with a set form is read whole by the main process. These find what can be shown of one while it arrives.

/** The reason and the merged lines of a conflict suggestion. */
export function liveMerge(text: string) {
  const part = (tag: string) => {
    const body = new RegExp(`<${tag}>\\n?([\\s\\S]*?)(?:</${tag}>|$)`).exec(text)?.[1] ?? ''
    // A closing tag that has only partly arrived.
    const cut = body.lastIndexOf('</')
    const whole = cut >= 0 && `</${tag}>`.startsWith(body.slice(cut)) ? body.slice(0, cut) : body
    return whole.replace(/\n$/, '')
  }
  return [part('reason'), part('result')].filter(Boolean).join('\n\n')
}

/** The reason and the messages of a split or tidy-up answer, which is JSON; the last one may be unfinished. */
export function liveJson(text: string) {
  return Array.from(text.matchAll(/"(?:reason|message)"\s*:\s*"((?:[^"\\]|\\[\s\S])*)/g), ([, raw]) => {
    const whole = raw!.replace(/\\u[\da-fA-F]{0,3}$/, '')
    try {
      return JSON.parse(`"${whole}"`) as string
    } catch {
      return whole
    }
  })
    .filter(Boolean)
    .join('\n')
}
